import { open } from 'node:fs/promises';

export type Demuxer = 'jpeg_pipe' | 'png_pipe' | 'webp_pipe' | 'gif' | 'mov' | 'matroska' | 'ogg' | 'mp3' | 'aac' | 'wav';

export const IMAGE_DEMUXERS: ReadonlySet<Demuxer> = new Set<Demuxer>(['jpeg_pipe', 'png_pipe', 'webp_pipe']);

/**
 * Menentukan format dari isi file, bukan dari mimetype pengirim. FFmpeg selalu dipaksa memakai
 * format ini, supaya playlist HLS/concat yang menyamar tidak bisa membaca file atau URL lain.
 */
export function sniff(head: Buffer): Demuxer | null {
  const text = (start: number, end: number) => head.toString('latin1', start, end);
  if (head.length < 12) return null;
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg_pipe';
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'png_pipe';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') {
    // FFmpeg tidak bisa membaca WebP animasi.
    const animated = text(12, 16) === 'VP8X' && (head[20]! & 0x02) !== 0;
    return animated ? null : 'webp_pipe';
  }
  if (text(0, 4) === 'GIF8') return 'gif';
  if (text(4, 8) === 'ftyp') return /^(hei|hev|mif1|msf1|avi)/.test(text(8, 12)) ? null : 'mov';
  if (head.readUInt32BE(0) === 0x1a45dfa3) return 'matroska';
  if (text(0, 4) === 'OggS') return 'ogg';
  if (text(0, 3) === 'ID3') return 'mp3';
  if (head[0] === 0xff && (head[1]! & 0xf6) === 0xf0) return 'aac';
  if (head[0] === 0xff && (head[1]! & 0xe0) === 0xe0 && (head[1]! & 0x06) !== 0) return 'mp3';
  return null;
}

export async function sniffFile(path: string): Promise<Demuxer | null> {
  const file = await open(path, 'r');
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(32), 0, 32, 0);
    return sniff(buffer.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
}
