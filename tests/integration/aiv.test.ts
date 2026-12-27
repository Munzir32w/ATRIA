import type { Game } from '../../src/services/game/index.js';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WAMessage } from 'baileys';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRegistry } from '../../src/commands/index.js';
import { parseConfig } from '../../src/config/env.js';
import { createMessageHandler } from '../../src/core/events.js';
import { Database } from '../../src/database/index.js';
import { JobQueue } from '../../src/queue/index.js';
import { AiAssistant } from '../../src/services/ai/assistant.js';
import type { AiManager } from '../../src/services/ai/manager.js';
import { ffmpeg, probe } from '../../src/services/media/ffmpeg.js';
import { Reactions } from '../../src/services/reactions/index.js';
import { isWholeWebp } from '../../src/services/reactions/exif.js';
import { PocketTts, type Tts } from '../../src/services/tts/index.js';

const SOURCES = fileURLToPath(new URL('../../assets/atria-reactions', import.meta.url));
const logger = pino({ level: 'silent' });
let root: string;
let out: string;
let db: Database;
let reactions: Reactions;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'atria-aiv-'));
  out = join(root, 'generated');
  db = new Database(join(root, 'atria.db'));
  reactions = new Reactions(db, SOURCES, out, root, logger);
  expect(await reactions.sync()).toEqual({ added: 20, repaired: 0, broken: 0 });
}, 120_000);
afterAll(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('katalog stiker reaksi', () => {
  it('semua ekspresi terisi, di bawah 100 KB, ber-author ATRIA AI', async () => {
    expect(new Set(db.stickers().map((s) => s.expression)).size).toBe(10);
    for (const row of db.stickers()) expect(row.bytes).toBeLessThanOrEqual(100 * 1024);
    const picked = (await reactions.pick('smug', 'chat-exif'))!;
    expect(isWholeWebp(picked.sticker)).toBe(true);
    expect(picked.sticker.toString('latin1')).toContain('"sticker-pack-publisher":"ATRIA AI"');
    // Masih bisa didekode setelah disisipi EXIF.
    const file = join(root, 'check.webp');
    await writeFile(file, picked.sticker);
    await ffmpeg('webp_pipe', file, ['-f', 'null', '-'], AbortSignal.timeout(20_000));
  });

  it('sinkron ulang dan restart tidak membuat duplikat', async () => {
    db.close();
    db = new Database(join(root, 'atria.db'));
    reactions = new Reactions(db, SOURCES, out, root, logger);
    expect(await reactions.sync()).toEqual({ added: 0, repaired: 0, broken: 0 });
    expect(db.stickers()).toHaveLength(20);
    expect(await readdir(out)).toHaveLength(20);
  });

  it('gambar yang ditukar menggantikan stiker lama; folder sumber kosong tidak mematikan semuanya', async () => {
    const source = join(root, 'swap');
    const folder = join(source, 'smug');
    await mkdir(folder, { recursive: true });
    const other = new Database(':memory:');
    const catalog = new Reactions(other, source, join(root, 'swap-out'), root, logger);
    await copyFile(join(SOURCES, 'smug', 'smug.webp'), join(folder, 'a.webp'));
    await catalog.sync();
    await copyFile(join(SOURCES, 'sad', 'cry.webp'), join(folder, 'a.webp'));
    expect((await catalog.sync()).added).toBe(1);
    expect(other.stickers().map((s) => s.status)).toEqual(['missing', 'ok']);
    expect(other.usableStickers('smug')).toHaveLength(1);
    await rm(folder, { recursive: true });
    await catalog.sync();
    expect(other.stickers().every((s) => s.status === 'ok')).toBe(true);
    other.close();
  }, 60_000);

  it('tidak mengulang stiker yang baru dipakai di chat yang sama', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 24; i++) ids.push((await reactions.pick('happy', 'chat-acak'))!.row.id);
    // Empat stiker, tiga terakhir dihindari: setiap empat berurutan selalu berbeda.
    for (let i = 3; i < ids.length; i++) expect(new Set(ids.slice(i - 3, i + 1)).size).toBe(4);
  });

  it('mencari lintas pack', async () => {
    const [first] = db.usableStickers('sad');
    db.addPack({ id: 'atria-sad-2', title: 'x', author: 'ATRIA AI', kind: 'static', expression: 'sad' });
    db.saveSticker({ ...first!, packId: 'atria-sad-2' });
    const packs = new Set<string>();
    for (let i = 0; i < 6; i++) packs.add((await reactions.pick('sad', 'chat-pack'))!.row.packId);
    expect(packs).toEqual(new Set(['atria-sad-1', 'atria-sad-2']));
  });

  it('file rusak tidak dikirim, dipakai neutral, lalu diperbaiki saat sinkron', async () => {
    const [only] = db.usableStickers('thinking');
    await writeFile(join(out, only!.file), 'rusak');
    const picked = (await reactions.pick('thinking', 'chat-rusak'))!;
    expect(picked.row.expression).toBe('neutral');
    expect(db.stickers().find((s) => s.id === only!.id)!.status).toBe('broken');
    expect((await reactions.sync()).repaired).toBe(1);
    expect(db.usableStickers('thinking')).toHaveLength(1);
  });
});

describe('.aiv', () => {
  const DM = '6289999999999@s.whatsapp.net';
  const tone: Tts = {
    async synthesize(_text, output) {
      await ffmpeg('wav', await sample(), ['-c:a', 'pcm_f32le', output], AbortSignal.timeout(20_000));
      return undefined;
    },
    close() {},
  };
  const sample = async () => fileURLToPath(new URL('../../assets/voice/atria.wav', import.meta.url));

  function setup(answer: string, tts: Tts = tone) {
    const send = vi.fn(async (..._args: unknown[]) => ({ key: { id: 'sent', remoteJid: DM } }) as WAMessage);
    const registry = createRegistry();
    db.registerCommands(registry.all().map((c) => c.name));
    const manager = { configured: true, chat: async () => ({ text: answer }) } as unknown as AiManager;
    const handler = createMessageHandler({
      config: parseConfig({ TEMP_DIR: join(root, 'temp'), OWNER_NUMBER: '6281111111111' }, {}),
      db,
      registry,
      info: { version: '1', status: 'online', messagesProcessed: 0, dependencies: { ffmpeg: true, ytdlp: false } },
      logger,
      send,
      queue: new JobQueue(1),
      voiceQueue: new JobQueue(2),
      game: {} as Game,
      gameQueue: new JobQueue(1),
      linkPreview: async () => null,
      ai: new AiAssistant(manager, 'ATRIA'),
      tts,
      reactions,
      typing: async () => {},
      download: async () => {
        throw new Error('tidak dipakai');
      },
    });
    let n = 0;
    const run = (text: string, jid = DM) =>
      handler({ type: 'notify', messages: [{ key: { remoteJid: jid, id: `${Math.random()}-${++n}` }, message: { conversation: text } } as WAMessage] });
    const sent = () => send.mock.calls.map((c) => c[1] as { audio?: Buffer; ptt?: boolean; seconds?: number; sticker?: Buffer; text?: string });
    return { run, sent };
  }

  it('mengirim voice note OGG Opus lalu satu stiker', async () => {
    const t = setup('{"answer":"Halo semuanya","expression":"happy"}');
    await t.run('.aiv sapa dong');
    const [voice, sticker, ...rest] = t.sent();
    expect(rest).toHaveLength(0);
    expect(voice).toMatchObject({ ptt: true, mimetype: 'audio/ogg; codecs=opus' });
    expect(voice!.audio!.toString('latin1', 0, 4)).toBe('OggS');
    const file = join(root, 'vn.ogg');
    await writeFile(file, voice!.audio!);
    const info = await probe('ogg', file, AbortSignal.timeout(20_000));
    expect(info.audioCodec).toBe('opus');
    expect(info.duration).toBeLessThanOrEqual(30.1);
    expect(isWholeWebp(sticker!.sticker!)).toBe(true);
  });

  it('TTS gagal: teks, stiker tetap dikirim', async () => {
    const broken: Tts = { synthesize: async () => Promise.reject(new Error('mati')), close() {} };
    const t = setup('{"answer":"Maaf ya","expression":"sad"}', broken);
    await t.run('.aiv hai');
    expect(t.sent()[0]!.text).toBe('~Atria\nMaaf ya');
    expect(t.sent()[1]!.sticker).toBeDefined();
  });

  it('jawaban berisi link dikirim sebagai teks', async () => {
    const t = setup('{"answer":"Buka https://example.com ya","expression":"neutral"}');
    await t.run('.aiv link');
    expect(t.sent()[0]!.text).toContain('https://example.com');
    expect(t.sent()[0]!.audio).toBeUndefined();
  });

  it('banyak pengguna sekaligus: semua terlayani dan folder sementara bersih', async () => {
    const t = setup('{"answer":"Oke","expression":"neutral"}');
    await Promise.all([1, 2, 3, 4, 5].map((i) => t.run('.aiv hai', `628000000000${i}@s.whatsapp.net`)));
    expect(t.sent().filter((c) => c.audio)).toHaveLength(5);
    expect(t.sent().filter((c) => c.sticker)).toHaveLength(5);
    expect(await readdir(join(root, 'temp'))).toEqual([]);
  });

  it('.tessuara mengirim satu voice note per sumber suara, hanya untuk pemilik', async () => {
    const t = setup('x');
    await t.run('.tessuara', '6281111111111@s.whatsapp.net');
    expect(t.sent().filter((c) => c.audio)).toHaveLength(4);
    await t.run('.tessuara');
    expect(t.sent().filter((c) => c.audio)).toHaveLength(4);
  });

  it('command stiker hanya untuk pemilik', async () => {
    const t = setup('x');
    await t.run('.stickercount');
    await t.run('.menu');
    expect(t.sent()[0]!.text).toContain('khusus pemilik');
    expect(t.sent()[1]!.text).not.toContain('.stickerlist');
  });
});

describe('PocketTts', () => {
  // Worker tiruan dengan protokol yang sama: satu baris JSON masuk, satu keluar.
  const fake = `require('readline').createInterface({input:process.stdin}).on('line',(l)=>{const j=JSON.parse(l);
    if(j.text==='mati')process.exit(3); if(j.text==='diam')return; console.log('log biasa');
    console.log(JSON.stringify(j.text==='gagal'?{ok:false,error:'rusak'}:{ok:true}))})`;
  const signal = () => AbortSignal.timeout(20_000);

  it('berurutan, melaporkan error, dan menyalakan ulang worker yang mati atau macet', async () => {
    const tts = new PocketTts(process.execPath, ['-e', fake], 1500);
    await Promise.all([tts.synthesize('a', 'x', signal()), tts.synthesize('b', 'x', signal())]);
    await expect(tts.synthesize('gagal', 'x', signal())).rejects.toThrow('rusak');
    await expect(tts.synthesize('mati', 'x', signal())).rejects.toThrow('kode 3');
    await tts.synthesize('a', 'x', signal());
    await expect(tts.synthesize('diam', 'x', signal())).rejects.toThrow('kelamaan');
    await tts.synthesize('a', 'x', signal());
    tts.close();
  });

  it('python belum dipasang: gagal dengan jelas, tidak menggantung', async () => {
    const tts = new PocketTts('/tidak/ada/python', []);
    await expect(tts.synthesize('a', 'x', signal())).rejects.toThrow('worker TTS');
  });
});
