import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../../utils/errors.js';
import { ffmpeg } from '../media/ffmpeg.js';
import type { Demuxer } from '../media/sniff.js';

// Batas stiker WhatsApp: 512x512, statis 100 KB, animasi 500 KB.
export const STATIC_LIMIT = 100 * 1024;
export const ANIMATED_LIMIT = 500 * 1024;
const SQUARE =
  'scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1';

export async function imageToSticker(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal): Promise<Buffer> {
  const output = join(dir, 'sticker.webp');
  for (const quality of [80, 55, 30, 10]) {
    await ffmpeg(demuxer, path, ['-vf', SQUARE, '-frames:v', '1', '-c:v', 'libwebp', '-pix_fmt', 'yuva420p', '-quality', String(quality), output], signal);
    const data = await readFile(output);
    if (data.length <= STATIC_LIMIT) return data;
  }
  throw new UserError('Gambarnya terlalu rumit, hasilnya masih kebesaran buat stiker~');
}

/** Mengembalikan stiker dan durasi yang benar-benar dipakai (untuk menyamakan suara). */
export async function videoToSticker(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal, maxSeconds = 6) {
  const output = join(dir, 'sticker.webp');
  // Diturunkan bertahap sampai muat di 500 KB.
  const presets = [
    { share: 1, fps: 15, quality: 60 },
    { share: 1, fps: 12, quality: 40 },
    { share: 0.8, fps: 10, quality: 25 },
    { share: 0.65, fps: 8, quality: 10 },
  ];
  for (const { share, fps, quality } of presets) {
    const seconds = Math.ceil(maxSeconds * share);
    await ffmpeg(
      demuxer,
      path,
      ['-an', '-vf', `fps=${fps},${SQUARE}`, '-c:v', 'libwebp_anim', '-pix_fmt', 'yuva420p', '-quality', String(quality), '-loop', '0', output],
      signal,
      ['-t', String(seconds)],
    );
    const sticker = await readFile(output);
    if (sticker.length <= ANIMATED_LIMIT) return { sticker, seconds };
  }
  throw new UserError('Videonya terlalu ramai, hasilnya masih kebesaran. Coba potong lebih pendek yaa~');
}
