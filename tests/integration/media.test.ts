import type { Game } from '../../src/services/game/index.js';
import type { Reactions } from '../../src/services/reactions/index.js';
// FFmpeg asli, dari pesan masuk sampai konten yang akan dikirim. Unduhan WhatsApp diganti file lokal.
import { execFileSync, spawnSync } from 'node:child_process';
import { createReadStream, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateWAMessageContent, type AnyMessageContent, type WAMessage } from 'baileys';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRegistry } from '../../src/commands/index.js';
import { parseConfig } from '../../src/config/env.js';
import { createMessageHandler } from '../../src/core/events.js';
import { Database } from '../../src/database/index.js';
import { AiAssistant } from '../../src/services/ai/assistant.js';
import { AiManager } from '../../src/services/ai/manager.js';
import { JobQueue } from '../../src/queue/index.js';
import { ANIMATED_LIMIT, SOUND_STICKER_LIMIT, STATIC_LIMIT } from '../../src/services/sticker/index.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const root = mkdtempSync(join(tmpdir(), 'atria-media-'));
const temp = join(root, 'temp');
const file = (name: string) => join(root, name);
const make = (name: string, ...args: string[]) =>
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args, file(name)]);

/** Ukuran kanvas, jumlah frame, dan flag alpha/animasi dari header WebP. */
function webp(data: Buffer) {
  expect(data.toString('latin1', 8, 12)).toBe('WEBP');
  let frames = 0;
  for (let at = 12; at + 8 <= data.length; ) {
    const size = data.readUInt32LE(at + 4);
    if (data.toString('latin1', at, at + 4) === 'ANMF') frames++;
    at += 8 + size + (size % 2);
  }
  const extended = data.toString('latin1', 12, 16) === 'VP8X';
  return {
    width: extended ? data.readUIntLE(24, 3) + 1 : data.readUInt16LE(26) & 0x3fff,
    height: extended ? data.readUIntLE(27, 3) + 1 : data.readUInt16LE(28) & 0x3fff,
    animated: extended && (data[20]! & 0x02) !== 0,
    frames,
  };
}

async function send(text: string, source: string, mediaType = 'documentMessage', env: Record<string, string> = {}) {
  const sent: (AnyMessageContent & Record<string, unknown>)[] = [];
  const db = new Database(':memory:');
  const registry = createRegistry();
  db.registerCommands(registry.all().map((c) => c.name));
  const handler = createMessageHandler({
    config: parseConfig({ TEMP_DIR: temp, ...env }, {}),
    db,
    registry,
    info: { version: '1', status: 'online', messagesProcessed: 0, dependencies: { ffmpeg: true, ytdlp: false } },
    logger: pino({ level: 'silent' }),
    queue: new JobQueue(2),
    linkPreview: async () => null,
    ai: new AiAssistant(new AiManager([], db, pino({ level: 'silent' })), 'ATRIA'),
    typing: async () => {},
    voiceQueue: new JobQueue(1),
    game: {} as Game,
    gameQueue: new JobQueue(1),
    tts: { synthesize: async () => undefined, close: () => {} },
    reactions: { pick: async () => null } as unknown as Reactions,
    download: async () => createReadStream(file(source)),
    send: async (_jid, content) => {
      sent.push(content as AnyMessageContent & Record<string, unknown>);
      return { key: { id: 'k' } } as WAMessage;
    },
  });
  const contextInfo = { stanzaId: 'q', quotedMessage: { [mediaType]: { fileLength: 100 } } };
  await handler({
    type: 'notify',
    messages: [{ key: { remoteJid: 'a@s.whatsapp.net', id: 'in' }, message: { extendedTextMessage: { text, contextInfo } } } as WAMessage],
  });
  return sent;
}
const stickerOf = (sent: Awaited<ReturnType<typeof send>>) => sent.find((c) => 'sticker' in c)?.sticker as Buffer;
const textsOf = (sent: Awaited<ReturnType<typeof send>>) => sent.map((c) => c.text as string).join('|');

describe.skipIf(!hasFfmpeg)('media dengan FFmpeg', () => {
  beforeAll(() => {
    make('wide.png', '-f', 'lavfi', '-i', 'color=red:s=800x400', '-frames:v', '1');
    make('photo.jpg', '-f', 'lavfi', '-i', 'testsrc2=s=1600x1200', '-frames:v', '1');
    make('clip.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=8', '-f', 'lavfi', '-i', 'sine=d=8', '-shortest', '-pix_fmt', 'yuv420p');
    make('noise.mp4', '-f', 'lavfi', '-i', 'nullsrc=s=512x512:r=30:d=7,geq=random(1)*255:128:128', '-pix_fmt', 'yuv420p');
    for (const name of ['tone.mp3', 'tone.m4a', 'tone.wav', 'tone.ogg', 'tone.opus']) {
      make(name, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3');
    }
    make('long.mp3', '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=40');
    make('long.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=360x450:r=30:d=40', '-f', 'lavfi', '-i', 'sine=d=40', '-shortest', '-pix_fmt', 'yuv420p');
    // 3 detik bergerak lalu 5 detik diam.
    make('hold.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=320x320:r=30:d=3', '-f', 'lavfi', '-i', 'color=blue:s=320x320:r=30:d=5', '-f', 'lavfi', '-i', 'sine=d=8',
      '-filter_complex', '[0][1]concat=n=2:v=1[v]', '-map', '[v]', '-map', '2:a', '-pix_fmt', 'yuv420p');
    // Latar diam, kotak kecil ("mulut") berganti warna tiap 0,25 detik.
    make('mouth.mp4', '-f', 'lavfi', '-i', 'color=white:s=640x640:r=30:d=4', '-f', 'lavfi', '-i', 'sine=d=4',
      '-vf', "drawbox=x=300:y=400:w=40:h=20:color=red:t=fill:enable='lt(mod(t,0.5),0.25)'", '-shortest', '-pix_fmt', 'yuv420p');
    make('silent.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:d=2', '-pix_fmt', 'yuv420p');
    writeFileSync(file('evil.mp4'), '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nfile:///etc/passwd\n#EXT-X-ENDLIST\n');
    writeFileSync(file('broken.png'), Buffer.from('\x89PNG\r\n\x1a\nsampah sampah', 'latin1'));
  }, 60_000);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('.s gambar lebar dipotong tengah jadi 1:1, tanpa tepi kosong', async () => {
    const sent = await send('.s', 'wide.png', 'imageMessage');
    const data = stickerOf(sent);
    expect(webp(data)).toMatchObject({ width: 512, height: 512, animated: false });
    expect(data.length).toBeLessThanOrEqual(STATIC_LIMIT);
    writeFileSync(file('out.webp'), data);
    const rgba = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file('out.webp'), '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: 2 ** 22 });
    expect(rgba[3]).toBe(255); // pojok terisi, bukan diberi tepi
    expect(rgba[(256 * 512 + 256) * 4 + 3]).toBe(255); // tengah
    expect(textsOf(sent)).toContain('Yatta');
  });

  it('.s foto JPEG besar tetap di bawah batas', async () => {
    expect(stickerOf(await send('.stiker', 'photo.jpg')).length).toBeLessThanOrEqual(STATIC_LIMIT);
  });

  it('.s video: WebP animasi maksimal 6 detik dan 500 KB', async () => {
    const data = stickerOf(await send('.s', 'clip.mp4', 'videoMessage'));
    expect(webp(data)).toMatchObject({ width: 512, height: 512, animated: true });
    expect(webp(data).frames).toBeGreaterThan(30);
    expect(webp(data).frames).toBeLessThanOrEqual(91);
    expect(data.length).toBeLessThanOrEqual(ANIMATED_LIMIT);
  }, 90_000);

  it('.s video yang mustahil dikompres ditolak dengan pesan jelas, bukan dikirim kebesaran', async () => {
    const sent = await send('.s', 'noise.mp4', 'videoMessage');
    expect(stickerOf(sent)).toBeUndefined();
    expect(textsOf(sent)).toContain('kebesaran');
  }, 110_000);

  it.each(['tone.mp3', 'tone.m4a', 'tone.wav', 'tone.ogg', 'tone.opus', 'clip.mp4'])('.sa vn %s menjadi voice note Opus', async (name) => {
    const note = (await send('.sa vn', name, 'audioMessage')).find((c) => 'audio' in c)!;
    expect(note).toMatchObject({ ptt: true, mimetype: 'audio/ogg; codecs=opus' });
    expect((note.audio as Buffer).toString('latin1', 0, 4)).toBe('OggS');
    expect((note.audio as Buffer).includes('OpusHead')).toBe(true);
    expect(note.seconds).toBeGreaterThanOrEqual(3);
    expect(note.waveform).toHaveLength(64);
    expect(Math.max(...(note.waveform as Uint8Array))).toBe(100);
  });

  /** Lewatkan hasil ke pipeline kirim Baileys asli (upload dipalsukan). */
  const throughBaileys = (content: AnyMessageContent) =>
    generateWAMessageContent(content, {
      jid: '6281234567890@s.whatsapp.net',
      upload: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/x' }),
    });

  it.each([
    ['video', 'clip.mp4', 'videoMessage', 8],
    ['audio saja', 'tone.mp3', 'audioMessage', 3],
    ['audio panjang', 'long.mp3', 'audioMessage', 30],
    ['video panjang', 'long.mp4', 'videoMessage', 30],
  ])('.sa %s: stiker animasi bersuara yang diterima Baileys', async (_label, name, type, seconds) => {
    const sent = await send('.sa', name, type);
    const content = sent.find((c) => 'sticker' in c)!;
    const sticker = content.sticker as Buffer;
    const sound = content.sound as Buffer;
    const canvas = webp(sticker);
    expect(canvas.animated).toBe(true);
    expect(canvas.width).toBe(canvas.height);
    expect(canvas.width).toBeGreaterThanOrEqual(224);
    // Klip pendek yang tenang tidak perlu turun resolusi.
    if (seconds < 20) expect(canvas.width).toBe(512);
    expect(sticker.length).toBeLessThanOrEqual(SOUND_STICKER_LIMIT);
    expect(sound[sound.indexOf('OpusHead') + 9]).toBe(2); // stereo
    expect(sound.length).toBeLessThanOrEqual(1_000_000);
    const message = await throughBaileys(content as unknown as AnyMessageContent);
    const inner = message.audioStickerMessage?.message?.stickerMessage;
    expect(inner).toMatchObject({ isAnimated: true, width: canvas.width, height: canvas.height });
    expect(inner?.audioMessage?.seconds).toBeGreaterThanOrEqual(seconds);
    expect(inner?.audioMessage?.seconds).toBeLessThanOrEqual(Math.min(seconds + 1, 30));
  }, 150_000);

  /** Jumlah durasi semua frame animasi, dalam milidetik. */
  const animationMs = (data: Buffer) => {
    let total = 0;
    for (let at = 12; at + 8 <= data.length; ) {
      const size = data.readUInt32LE(at + 4);
      if (data.toString('latin1', at, at + 4) === 'ANMF') total += data.readUIntLE(at + 20, 3);
      at += 8 + size + (size % 2);
    }
    return total;
  };

  it('.sa: akhir video yang diam tidak memendekkan animasi', async () => {
    const data = stickerOf(await send('.sa', 'hold.mp4', 'videoMessage'));
    expect(webp(data).frames).toBeLessThan(80); // 3 detik x 20 fps; 5 detik yang diam terbuang
    expect(animationMs(data)).toBeGreaterThanOrEqual(7_900);
    expect(animationMs(data)).toBeLessThanOrEqual(8_200);
  }, 90_000);

  it('.sa: perubahan kecil di latar diam tidak ikut terbuang', async () => {
    const data = stickerOf(await send('.sa', 'mouth.mp4', 'videoMessage'));
    expect(webp(data)).toMatchObject({ width: 512 });
    expect(webp(data).frames).toBeGreaterThanOrEqual(16); // 16 pergantian dalam 4 detik
    expect(webp(data).frames).toBeLessThan(30);
  }, 90_000);

  it('.sa memberi tahu kalau audionya dipotong', async () => {
    expect(textsOf(await send('.sa', 'long.mp3', 'audioMessage'))).toContain('30 detik pertama');
  }, 150_000);

  it('.sa pada video tanpa suara menyarankan .s', async () => {
    const sent = await send('.sa', 'silent.mp4', 'videoMessage');
    expect(stickerOf(sent)).toBeUndefined();
    expect(textsOf(sent)).toContain('Tidak ada suaranya');
  });

  it('menolak playlist menyamar, file rusak, dan jenis yang salah', async () => {
    expect(textsOf(await send('.s', 'evil.mp4', 'videoMessage'))).toContain('belum bisa');
    expect(textsOf(await send('.sa', 'evil.mp4'))).toContain('belum bisa');
    expect(textsOf(await send('.s', 'broken.png'))).toMatch(/rusak|error/);
    expect(textsOf(await send('.s', 'tone.mp3'))).toContain('bukan gambar');
    expect(textsOf(await send('.sa', 'wide.png'))).toContain('Tidak ada suaranya');
  });

  it('batas ukuran dihitung dari byte asli, bukan klaim pengirim', async () => {
    expect(readFileSync(file('tone.wav')).length).toBeGreaterThan(1000);
    const sent = await send('.sa', 'tone.wav', 'audioMessage', { MAX_FILE_SIZE: '1000' });
    expect(textsOf(sent)).toContain('kebesaran');
  });

  it('tidak meninggalkan file sementara', () => {
    expect(readdirSync(temp)).toEqual([]);
  });
});
