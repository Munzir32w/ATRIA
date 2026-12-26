import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../../utils/errors.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import type { Demuxer } from '../media/sniff.js';
import { firstThatFits, SOUND_STICKER_LIMIT, type Preset } from '../sticker/index.js';

const MAX_VOICE_SECONDS = 600;
const BARS = 64;

/** 64 batang 0-100, seperti gelombang voice note WhatsApp. */
function toWaveform(pcm: Buffer): Uint8Array {
  const samples = Math.floor(pcm.length / 2);
  const size = Math.max(1, Math.floor(samples / BARS));
  const levels = Array.from({ length: BARS }, (_, bar) => {
    let sum = 0;
    let count = 0;
    for (let i = bar * size; i < Math.min(samples, (bar + 1) * size); i++, count++) sum += Math.abs(pcm.readInt16LE(i * 2));
    return count ? sum / count : 0;
  });
  const peak = Math.max(...levels, 1);
  return new Uint8Array(levels.map((level) => Math.round((level / peak) * 100)));
}

export async function toVoiceNote(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal, maxSeconds = MAX_VOICE_SECONDS) {
  const output = join(dir, 'voice.ogg');
  await ffmpeg(
    demuxer,
    path,
    ['-map', '0:a:0', '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '48k', '-application', 'voip', output],
    signal,
    ['-t', String(maxSeconds)],
  );
  const pcm = await ffmpeg('ogg', output, ['-ac', '1', '-ar', '4000', '-f', 's16le', 'pipe:1'], signal);
  const { duration } = await probe('ogg', output, signal);
  return { audio: await readFile(output), seconds: Math.max(1, Math.ceil(duration)), waveform: toWaveform(pcm) };
}

/** Animasi gelombang sebagai gambar stiker untuk input yang hanya audio. */
const WAVE_PRESETS: Preset[] = [
  { px: 512, fps: 12, quality: 60 },
  { px: 512, fps: 10, quality: 40 },
  { px: 512, fps: 8, quality: 20 },
  { px: 384, fps: 6, quality: 10 },
  { px: 320, fps: 5, quality: 10 },
  { px: 256, fps: 4, quality: 5 },
];

export async function toVisualizer(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal, seconds: number) {
  const output = join(dir, 'visual.webp');
  const { sticker, preset } = await firstThatFits(WAVE_PRESETS, seconds <= 10 ? 0 : 2, SOUND_STICKER_LIMIT, async ({ px, fps, quality }) => {
    // draw=full: mode bawaan menumpuk warna sampai meluap (pink jadi biru).
    const filter =
      `[0:a:0]aformat=channel_layouts=mono,showwaves=s=${px}x${(px * 5) / 8}:mode=cline:draw=full:rate=${fps}:scale=sqrt:colors=0xFF5FA2,` +
      `format=rgba,colorkey=black:0.01:0,pad=${px}:${px}:0:(oh-ih)/2:color=black@0[v]`;
    await ffmpeg(
      demuxer,
      path,
      ['-filter_complex', filter, '-map', '[v]', '-c:v', 'libwebp_anim', '-pix_fmt', 'yuva420p', '-quality', String(quality), '-loop', '0', output],
      signal,
      ['-t', String(seconds)],
    );
    return readFile(output);
  });
  return { sticker, px: preset.px, fps: preset.fps };
}

/** Suara stiker: Ogg Opus, sepanjang animasinya (WhatsApp membatasi 30 detik dan 1 MB). */
export async function toStickerSound(demuxer: Demuxer, path: string, dir: string, seconds: number, signal: AbortSignal) {
  const output = join(dir, 'sound.ogg');
  await ffmpeg(demuxer, path, ['-map', '0:a:0', '-vn', '-ac', '2', '-c:a', 'libopus', '-b:a', '96k', output], signal, [
    // Sedikit di bawah 30: Baileys menolak suara yang lewat walau hanya beberapa milidetik.
    '-t',
    String(Math.min(seconds, 29.9)),
  ]);
  return readFile(output);
}
