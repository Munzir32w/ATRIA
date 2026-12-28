import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../../utils/errors.js';
import { ffmpeg } from '../media/ffmpeg.js';
import type { Demuxer } from '../media/sniff.js';

// Batas stiker WhatsApp: 512x512, statis 100 KB, animasi 500 KB.
export const STATIC_LIMIT = 100 * 1024;
export const ANIMATED_LIMIT = 500 * 1024;
// Stiker bersuara boleh lebih besar, jadi gambarnya tidak perlu dikompres habis-habisan.
// 2 MB di luar angka resmi mana pun; turunkan lewat STICKER_SOUND_MAX_KB kalau tidak tampil.
export const SOUND_STICKER_LIMIT = 2048 * 1024;
/** Potong tengah jadi 1:1. */
const square = (px: number) =>
  `scale=${px}:${px}:force_original_aspect_ratio=increase:flags=lanczos,crop=${px}:${px},format=rgba,setsar=1`;
/** Gambar utuh di kanvas 1:1 (untuk stiker reaksi, supaya hiasannya tidak terpotong). */
const contain = (px: number) =>
  `scale=${px}:${px}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=${px}:${px}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1`;

export async function imageToSticker(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal, fit: 'crop' | 'contain' = 'crop'): Promise<Buffer> {
  const filter = fit === 'crop' ? square(512) : contain(512);
  const output = join(dir, 'sticker.webp');
  for (const quality of [80, 55, 30, 10]) {
    await ffmpeg(demuxer, path, ['-vf', filter, '-frames:v', '1', '-c:v', 'libwebp', '-pix_fmt', 'yuva420p', '-quality', String(quality), output], signal);
    const data = await readFile(output);
    if (data.length <= STATIC_LIMIT) return data;
  }
  throw new UserError('Gambarnya terlalu rumit, hasilnya masih kebesaran buat stiker~');
}

export interface Preset {
  px: number;
  fps: number;
  quality: number;
  seconds?: number;
}

/** Perkiraan relatif ukuran hasil suatu preset, untuk memilih lompatan berikutnya. */
const cost = (p: Preset) => (p.px / 512) ** 2 * (p.fps / 15) * (0.45 + p.quality / 90) * (p.seconds ?? 1);

/**
 * Preset diurutkan dari yang terbaik. Kalau kebesaran, langsung lompat ke preset yang
 * diperkirakan muat, supaya CPU kecil tidak membuang waktu mencoba satu per satu.
 */
export async function firstThatFits<T extends Preset>(
  presets: T[],
  start: number,
  limit: number,
  encode: (preset: T) => Promise<Buffer>,
): Promise<{ sticker: Buffer; preset: T }> {
  for (let i = start; i < presets.length; ) {
    const preset = presets[i]!;
    const sticker = await encode(preset);
    if (sticker.length <= limit) return { sticker, preset };
    const target = cost(preset) * (limit / sticker.length) * 1.05;
    let next = i + 1;
    while (next < presets.length - 1 && cost(presets[next]!) > target) next++;
    i = next;
  }
  throw new UserError('Videonya terlalu ramai, hasilnya masih kebesaran. Coba potong lebih pendek yaa~');
}

/** `dedupe` membuang frame kembar: anime hanya berganti gambar sekitar 8-12 kali per detik. */
async function animate(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal, seconds: number, preset: Preset, dedupe = false) {
  const output = join(dir, 'sticker.webp');
  const filters = [`fps=${preset.fps}`, ...(dedupe ? ['mpdecimate=hi=1536:lo=640:frac=0.5'] : []), square(preset.px)].join(',');
  await ffmpeg(
    demuxer,
    path,
    [
      '-an', '-vf', filters, ...(dedupe ? ['-fps_mode', 'vfr'] : []),
      '-c:v', 'libwebp_anim', '-pix_fmt', 'yuva420p', '-quality', String(preset.quality), '-loop', '0', output,
    ],
    signal,
    ['-t', String(seconds)],
  );
  return readFile(output);
}

/**
 * Frame kembar di akhir ikut terbuang, sehingga animasi jadi lebih pendek dari suaranya.
 * Perpanjang frame terakhir (field durasi 24-bit di chunk ANMF) sampai genap.
 */
export function stretchToDuration(webp: Buffer, totalMs: number): Buffer {
  let elapsed = 0;
  let last = -1;
  for (let at = 12; at + 8 <= webp.length; ) {
    const size = webp.readUInt32LE(at + 4);
    if (webp.toString('latin1', at, at + 4) === 'ANMF') {
      last = at + 20;
      elapsed += webp.readUIntLE(last, 3);
    }
    at += 8 + size + (size % 2);
  }
  if (last >= 0 && totalMs > elapsed) webp.writeUIntLE(webp.readUIntLE(last, 3) + totalMs - elapsed, last, 3);
  return webp;
}

// .s: stiker biasa, durasinya boleh dipotong supaya muat.
const PLAIN_PRESETS = [
  { px: 512, seconds: 6, fps: 15, quality: 60 },
  { px: 512, seconds: 6, fps: 12, quality: 40 },
  { px: 512, seconds: 5, fps: 10, quality: 25 },
  { px: 512, seconds: 4, fps: 8, quality: 10 },
];

export async function videoToSticker(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal) {
  return firstThatFits(PLAIN_PRESETS, 0, ANIMATED_LIMIT, (p) => animate(demuxer, path, dir, signal, p.seconds, p));
}

// Stiker bersuara: resolusi ditentukan durasi, lalu fps dipertahankan setinggi yang masih muat.
const SHORT_MS = 20_000;
const SOUND_STEPS = [
  [20, 60], [20, 40], [20, 25], [20, 15], [15, 25], [12, 25], [10, 25], [8, 20], [6, 15], [5, 12], [4, 10], [3, 10],
] as const;

/** Di bawah 20 detik 384 px; 20-30 detik 256 px. */
export function soundPresets(durationMs: number): Preset[] {
  const px = durationMs < SHORT_MS ? 384 : 256;
  return SOUND_STEPS.map(([fps, quality]) => ({ px, fps, quality }));
}

export async function videoToSoundSticker(
  demuxer: Demuxer,
  path: string,
  dir: string,
  signal: AbortSignal,
  seconds: number,
  durationMs = seconds * 1000,
  limit = SOUND_STICKER_LIMIT,
) {
  const { sticker, preset } = await firstThatFits(soundPresets(durationMs), 0, limit, (p) =>
    animate(demuxer, path, dir, signal, seconds, p, true),
  );
  return { sticker: stretchToDuration(sticker, durationMs), px: preset.px, fps: preset.fps };
}
