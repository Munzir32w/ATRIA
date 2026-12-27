import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import jsqr from 'jsqr';
import { encode } from 'uqr';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import type { Demuxer } from '../media/sniff.js';

// Tipe paketnya keliru untuk ESM; saat dijalankan `default` memang fungsinya.
const jsQR = jsqr as unknown as typeof jsqr.default;

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4);
  const check = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, check]);
}

/** QR sebagai PNG abu-abu, ditulis sendiri: tidak perlu FFmpeg atau library gambar. */
export function qrPng(text: string, scale = 10): Buffer {
  const { data } = encode(text, { border: 4 });
  const side = data.length * scale;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 8; // 8 bit, grayscale
  const rows: Buffer[] = [];
  for (const line of data) {
    const row = Buffer.alloc(side + 1, 255); // byte pertama = filter 0
    row[0] = 0;
    line.forEach((dark, x) => dark && row.fill(0, 1 + x * scale, 1 + (x + 1) * scale));
    for (let i = 0; i < scale; i++) rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Isi QR pada gambar, atau null kalau tidak ketemu. */
export async function readQr(demuxer: Demuxer, path: string, dir: string, signal: AbortSignal): Promise<string | null> {
  const info = await probe(demuxer, path, signal);
  const width = Math.min(1024, info.width ?? 1024);
  const raw = join(dir, 'raw');
  await ffmpeg(demuxer, path, ['-vf', `scale=${width}:-2`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', raw], signal);
  const pixels = await readFile(raw);
  const height = pixels.length / 4 / width;
  return jsQR(new Uint8ClampedArray(pixels), width, height)?.data ?? null;
}
