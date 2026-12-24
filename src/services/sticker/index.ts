import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../../utils/errors.js';
import { ffmpeg } from '../media/ffmpeg.js';
import type { Demuxer } from '../media/sniff.js';

// Batas stiker WhatsApp: 512x512, statis 100 KB, animasi 500 KB.
export const STATIC_LIMIT = 100 * 1024;
export const ANIMATED_LIMIT = 500 * 1024;
// Stiker bersuara boleh lebih besar, jadi gambarnya tidak perlu dikompres habis-habisan.
export const SOUND_STICKER_LIMIT = 950 * 1024;
const square = (px: number) =>
  `scale=${px}:${px}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=${px}:${px}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1`;
const SQUARE = square(512);

export async function imageToSticker(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal): Promise<Buffer> {
  const output = join(dir, 'sticker.webp');
  for (const quality of [80, 55, 30, 10]) {
    await ffmpeg(demuxer, path, ['-vf', SQUARE, '-frames:v', '1', '-c:v', 'libwebp', '-pix_fmt', 'yuva420p', '-quality', String(quality), output], signal);
    const data = await readFile(output);
    if (data.length <= STATIC_LIMIT) return data;
  }
  throw new UserError('Gambarnya terlalu rumit, hasilnya masih kebesaran buat stiker~');
}

export interface Preset {
  px: number;
  fps: number;
  quality: number;
}

/**
 * Mencoba preset dari yang terbaik sampai hasilnya muat. Kalau kelebihannya jauh, beberapa
 * tingkat dilompati: tingkat berikutnya pasti belum muat dan hanya membuang waktu.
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
    const ratio = sticker.length / limit;
    const step = ratio > 2.5 ? 3 : ratio > 1.6 ? 2 : 1;
    i = i === presets.length - 1 ? presets.length : Math.min(i + step, presets.length - 1);
  }
  throw new UserError('Videonya terlalu ramai, hasilnya masih kebesaran. Coba potong lebih pendek yaa~');
}

async function animate(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal, seconds: number, preset: Preset) {
  const output = join(dir, 'sticker.webp');
  await ffmpeg(
    demuxer,
    path,
    ['-an', '-vf', `fps=${preset.fps},${square(preset.px)}`, '-c:v', 'libwebp_anim', '-pix_fmt', 'yuva420p', '-quality', String(preset.quality), '-loop', '0', output],
    signal,
    ['-t', String(seconds)],
  );
  return readFile(output);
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

// Stiker bersuara: durasi tidak dipotong, jadi yang diturunkan fps, kualitas, lalu resolusi.
const SOUND_PRESETS: Preset[] = [
  { px: 512, fps: 15, quality: 75 },
  { px: 512, fps: 15, quality: 50 },
  { px: 512, fps: 12, quality: 40 },
  { px: 512, fps: 10, quality: 25 },
  { px: 384, fps: 10, quality: 30 },
  { px: 384, fps: 8, quality: 20 },
  { px: 320, fps: 6, quality: 20 },
  { px: 256, fps: 5, quality: 10 },
];

export async function videoToSoundSticker(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal, seconds: number) {
  // Klip panjang hampir pasti tidak muat di preset teratas.
  const start = seconds <= 10 ? 0 : seconds <= 20 ? 2 : 3;
  const { sticker, preset } = await firstThatFits(SOUND_PRESETS, start, SOUND_STICKER_LIMIT, (p) =>
    animate(demuxer, path, dir, signal, seconds, p),
  );
  return { sticker, px: preset.px };
}
