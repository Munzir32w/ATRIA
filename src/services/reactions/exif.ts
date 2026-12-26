/** Metadata stiker WhatsApp (nama pack dan author) sebagai chunk EXIF di dalam WebP 512x512. */
export function withStickerInfo(webp: Buffer, info: { id: string; name: string; publisher: string }): Buffer {
  const json = Buffer.from(
    JSON.stringify({ 'sticker-pack-id': info.id, 'sticker-pack-name': info.name, 'sticker-pack-publisher': info.publisher }),
  );
  // Header TIFF dengan satu tag 0x5741 yang menunjuk ke JSON di offset 22.
  const tiff = Buffer.from('49492a0008000000010041570700000000001600 0000'.replaceAll(' ', ''), 'hex');
  tiff.writeUInt32LE(json.length, 14);

  const chunk = (name: string, data: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(data.length);
    return Buffer.concat([Buffer.from(name), size, data, Buffer.alloc(data.length % 2)]);
  };
  let body = webp.subarray(12);
  if (body.toString('latin1', 0, 4) === 'VP8X') {
    body = Buffer.from(body);
  } else {
    // WebP sederhana belum punya VP8X: kanvas 512x512 disimpan sebagai (ukuran - 1).
    const header = Buffer.from([0, 0, 0, 0, 0xff, 0x01, 0, 0xff, 0x01, 0]);
    if (body.toString('latin1', 0, 4) === 'VP8L') header[0] = 0x10;
    body = Buffer.concat([chunk('VP8X', header), body]);
  }
  body[8]! |= 0x08; // bendera "ada EXIF"
  const size = Buffer.alloc(4);
  const exif = chunk('EXIF', Buffer.concat([tiff, json]));
  size.writeUInt32LE(4 + body.length + exif.length);
  return Buffer.concat([Buffer.from('RIFF'), size, Buffer.from('WEBP'), body, exif]);
}

/** WebP utuh: header benar dan ukurannya sesuai isi file. */
export const isWholeWebp = (data: Buffer) =>
  data.length > 20 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP' && data.readUInt32LE(4) + 8 === data.length;
