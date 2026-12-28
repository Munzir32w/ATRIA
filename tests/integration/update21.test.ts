import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import type { WAMessage, WAMessageKey } from 'baileys';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRegistry } from '../../src/commands/index.js';
import { parseConfig } from '../../src/config/env.js';
import { createMessageHandler } from '../../src/core/events.js';
import { Database } from '../../src/database/index.js';
import { JobQueue } from '../../src/queue/index.js';
import { AiAssistant } from '../../src/services/ai/assistant.js';
import type { AiManager } from '../../src/services/ai/manager.js';
import { validateUrl } from '../../src/services/downloader/DownloadValidator.js';
import { twitter } from '../../src/services/downloader/TwitterDownloader.js';
import { AtriaPlay } from '../../src/services/atria-play/client.js';
import { Game } from '../../src/services/game/index.js';
import { Sessions } from '../../src/services/game/sessions.js';
import type { Reactions } from '../../src/services/reactions/index.js';
import { readZip, unzip, writeZip } from '../../src/services/rpgm/core.js';
import { translateGame } from '../../src/services/rpgm/engine.js';
import { RpgmJobs } from '../../src/services/rpgm/job.js';
import { imageToSticker, videoToSticker } from '../../src/services/sticker/index.js';
import { dayOf } from '../../src/services/utility/time.js';
import { AniList, isAdultAge } from '../../src/services/waifu/anilist.js';
import { claimByReaction, CLAIM_MS, Claims } from '../../src/services/waifu/claims.js';
import type { Features } from '../../src/types/index.js';

const logger = pino({ level: 'silent' });
const OWNER = '6281000000000@s.whatsapp.net';
const ANI = '6282000000001@s.whatsapp.net';
const BUDI = '6282000000002@s.whatsapp.net';
const GROUP = '12036300000000@g.us';
let root: string;

beforeAll(async () => void (root = await mkdtemp(join(tmpdir(), 'atria-21-'))));
afterAll(async () => rm(root, { recursive: true, force: true }));

const character = (id: number, gender: string, age: string | null, isAdult = false) => ({
  id,
  name: { full: `Karakter ${id}` },
  gender,
  age,
  siteUrl: `https://anilist.co/character/${id}`,
  image: { large: `https://s4.anilist.co/file/${id}.png` },
  media: { nodes: [{ isAdult, title: { romaji: 'Seri' } }] },
});
const anilistResponse = () =>
  Response.json({
    data: { Page: { characters: [character(1, 'Female', '16'), character(2, 'Female', null), character(3, 'Female', '17-19'), character(4, 'Female', '25', true), character(5, 'Female', '23'), character(6, 'Male', '30')] } },
  });

function setup(env: Record<string, string> = {}, web: (url: string, init?: RequestInit) => Response | Promise<Response> = () => anilistResponse()) {
  const db = new Database(':memory:');
  const registry = createRegistry();
  db.registerCommands(registry.all().map((c) => c.name));
  const sent: { chat: string; content: any }[] = [];
  const send = async (chat: string, content: any) => {
    sent.push({ chat, content });
    return { key: { id: `bot${sent.length}`, remoteJid: chat } } as WAMessage;
  };
  const request = vi.fn(async (url: unknown, init?: RequestInit) => web(String(url), init));
  const config = parseConfig({ TEMP_DIR: join(root, 'temp'), OWNER_NUMBER: '6281000000000', ...env }, {});
  const claims = new Claims();
  const rpgm = new RpgmJobs({
    tempDir: join(root, 'temp'),
    cacheDb: ':memory:',
    maxBytes: config.rpgm.maxBytes,
    timeoutMs: 60_000,
    logger,
    translate: async ({ input, output }) => {
      await writeFile(output, await readFile(input));
      return { total: 3, translated: 3, failed: 0, files: 1, long: 0, lost: 0 };
    },
  });
  const features = {
    claims,
    rpgm,
    anilist: new AniList(request as unknown as typeof fetch, logger),
    sessions: new Sessions(() => {}),
    request: request as unknown as typeof fetch,
    userId: async (jid: string) => jid,
    self: () => ({ id: OWNER }),
    cooldowns: new Map(),
  } as unknown as Features;
  const seen: string[] = [];
  const linkPreview = vi.fn(async (_link: string, _card?: unknown) => null);
  const handler = createMessageHandler({
    config,
    db,
    registry,
    info: { version: '2.1', status: 'online', messagesProcessed: 0, dependencies: { ffmpeg: true, ytdlp: false } },
    logger,
    send,
    download: async () => Readable.from([Buffer.from('isi zip')]),
    queue: new JobQueue(3),
    voiceQueue: new JobQueue(1),
    gameQueue: new JobQueue(3),
    game: new Game(db.game, new AtriaPlay(undefined, logger)),
    linkPreview,
    ai: new AiAssistant({ configured: false } as AiManager, 'ATRIA'),
    tts: { synthesize: async () => undefined, close() {} },
    reactions: {} as Reactions,
    typing: async () => {},
    features,
    middlewares: [async ({ text }) => void seen.push(text)],
    now: (() => { let n = 0; return () => (n += 60_000); })(),
  });
  let n = 0;
  const say = (text: string, from = ANI, extra: { chat?: string; message?: object; fromMe?: boolean; mention?: string[] } = {}) => {
    const chat = extra.chat ?? from;
    const key: WAMessageKey = { id: `u${++n}`, remoteJid: chat, ...(chat === GROUP && { participant: from }), ...(extra.fromMe && { fromMe: true }) };
    const message = extra.message ?? (extra.mention ? { extendedTextMessage: { text, contextInfo: { mentionedJid: extra.mention } } } : { conversation: text });
    return handler({ type: 'notify', messages: [{ key, message, pushName: 'Ani' } as WAMessage] });
  };
  const texts = () => sent.flatMap((s) => (s.content.text ? [s.content.text as string] : []));
  const last = () => texts().at(-1) ?? '';
  return { db, say, sent, last, texts, seen, claims, features, rpgm, linkPreview, request, send };
}

describe('menu, status, dan limit', () => {
  it('menu utama: profil dan jumlah perintah; per kategori dan semua', async () => {
    const t = setup();
    await t.say('.menu');
    expect(t.last()).toContain('👤 Ani');
    expect(t.last()).toContain('Level  : 1 (0/100 XP)');
    expect(t.last().startsWith('╭─── 🌸 ATRIA CHAN ───╮')).toBe(true);
    expect(t.last()).not.toContain('ATRIA BOT');
    expect(t.last()).toContain('Status : Gratis');
    expect(t.last()).toContain('10/10 hari ini');
    expect(t.last()).toMatch(/\.menu tools \(\d+ perintah\)/);
    expect(t.last()).not.toContain('.calc');
    await t.say('.menu tools');
    expect(t.last()).toContain('.calc');
    expect(t.last()).not.toContain('.mancing');
    await t.say('.menu download');
    expect(t.last()).toContain('.xdl');
    await t.say('.menu all');
    for (const name of ['.calc', '.mancing', '.w', '.img', '.rpgm']) expect(t.last()).toContain(name);
    expect(t.last()).not.toContain('.addvip');
    await t.say('.menu', OWNER, { fromMe: true });
    expect(t.last()).toContain('Status : Dev');
    expect(t.last()).toContain('unlimited');
  });

  it('gratis 10 per hari; gagal tidak memotong; command gratis tidak dihitung', async () => {
    const t = setup();
    for (let i = 0; i < 15; i++) await t.say('.shortlink bukan-url'); // gagal: dikembalikan
    await t.say('.ping');
    const day = dayOf(Date.now(), 'Asia/Jakarta');
    expect(t.db.social.limitUsed(ANI, day)).toBe(0);
    for (let i = 0; i < 10; i++) await t.say('.w');
    expect(t.db.social.limitUsed(ANI, day)).toBe(10);
    await t.say('.w');
    expect(t.last()).toContain('Limit harianmu habis (10/hari untuk Gratis)');
    await t.say('.calc 1+1');
    expect(t.last()).toContain('= 2');
  });

  it('addvip, addvvip, delvip hanya pemilik', async () => {
    const t = setup();
    await t.say('.addvip', ANI, { mention: [ANI] });
    expect(t.last()).toContain('khusus pemilik');
    await t.say('.addvip 082000000001', OWNER, { fromMe: true, chat: BUDI });
    expect(t.db.social.tier(ANI)).toBe('vip');
    await t.say('.menu');
    expect(t.last()).toContain('100/100');
    await t.say('.addvvip', OWNER, { mention: [ANI] });
    await t.say('.menu');
    expect(t.last()).toContain('Status : VVIP');
    for (let i = 0; i < 20; i++) await t.say('.w');
    expect(t.texts().filter((x) => x.includes('Limit harianmu habis'))).toHaveLength(0);
    await t.say('.delvip', OWNER, { mention: [ANI] });
    expect(t.db.social.tier(ANI)).toBeNull();
  });

  it('.bot off membuat bot diam di grup itu, termasuk fitur pasif; hanya pemilik yang menyalakan', async () => {
    const t = setup();
    await t.say('.bot off', ANI, { chat: GROUP });
    expect(t.last()).toContain('khusus pemilik');
    await t.say('.bot off', OWNER, { chat: GROUP });
    expect(t.last()).toContain('dimatikan');
    const count = t.sent.length;
    const observed = t.seen.length;
    await t.say('.ping', ANI, { chat: GROUP });
    await t.say('halo', ANI, { chat: GROUP });
    await t.say('.ping', OWNER, { chat: GROUP });
    await t.say('.bot on', ANI, { chat: GROUP });
    expect(t.sent).toHaveLength(count);
    expect(t.seen).toHaveLength(observed);
    await t.say('.calc 1+1', ANI); // chat lain tidak terpengaruh
    expect(t.last()).toContain('= 2');
    await t.say('.bot on', OWNER, { chat: GROUP });
    await t.say('.calc 2+2', ANI, { chat: GROUP });
    expect(t.last()).toContain('= 4');
  });

  it('.xdl hanya menerima link X', () => {
    expect(validateUrl('https://x.com/a/status/1?s=20', twitter).hostname).toBe('x.com');
    expect(validateUrl('http://twitter.com/a/status/1', twitter).protocol).toBe('https:');
    for (const bad of ['https://x.com.jahat.example/a', 'https://example.com/x.com', 'https://t.co/abc']) {
      expect(() => validateUrl(bad, twitter)).toThrow();
    }
  });
});

describe('gacha waifu/husbu', () => {
  it('hanya karakter dewasa yang tercatat', async () => {
    expect([isAdultAge('18'), isAdultAge('25-27'), isAdultAge('1000+')]).toEqual([true, true, true]);
    for (const age of [null, '', '16', '17-19', 'Unknown', '2 (adult body)']) expect(isAdultAge(age), String(age)).toBe(false);
    const anilist = new AniList((async () => anilistResponse()) as typeof fetch, logger);
    for (let i = 0; i < 20; i++) expect((await anilist.random('waifu', AbortSignal.timeout(5000))).charId).toBe(5);
    expect((await anilist.random('husbu', AbortSignal.timeout(5000))).charId).toBe(6);
  });

  it('mengirim link AniList dengan pratinjau, lalu diklaim dengan reaksi hati', async () => {
    const t = setup();
    await t.say('.w', ANI, { chat: GROUP });
    const roll = t.sent.at(-1)!;
    expect(roll.content.text).toContain('https://anilist.co/character/5');
    expect(t.linkPreview).toHaveBeenCalledWith('https://anilist.co/character/5', {
      title: 'Karakter 5', description: 'Seri', image: 'https://s4.anilist.co/file/5.png',
    });
    const id = `bot${t.sent.length}`;
    const deps = { claims: t.claims, store: t.db.social, userId: async (k: WAMessageKey) => k.participant!, selfId: () => OWNER, muted: () => false, send: t.send, logger };
    const react = (text: string, who: string, target = id) => claimByReaction(deps, { key: { id: target }, reaction: { text, key: { participant: who, remoteJid: GROUP } } });
    await react('😂', BUDI);
    await react('♥️', BUDI, 'pesan-lain');
    expect(t.db.social.waifus(BUDI, 'waifu')).toHaveLength(0);
    await Promise.all([react('❤️', BUDI), react('♥️', ANI)]);
    expect(t.db.social.waifus(BUDI, 'waifu')).toHaveLength(1);
    expect(t.db.social.waifus(ANI, 'waifu')).toHaveLength(0);
    expect(t.last()).toContain('mengklaim *Karakter 5*');
    await t.say('.waifulist', BUDI);
    expect(t.last()).toContain('1. Karakter 5 — Seri');
    await t.say('.husbulist', BUDI);
    expect(t.last()).toContain('Belum punya husbu');
  });

  it('klaim kedaluwarsa setelah 5 menit', () => {
    const claims = new Claims();
    const card = { charId: 1, kind: 'waifu' as const, name: 'a', series: 'b', url: 'u', image: 'i' };
    claims.add('m', GROUP, card, 0);
    expect(claims.take('m', CLAIM_MS + 1)).toBeUndefined();
  });
});

describe('.img', () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'token-rahasia-1234567890' };
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1]);

  it('memanggil Cloudflare dan mengirim gambarnya', async () => {
    const t = setup(env, () => Response.json({ success: true, result: { image: jpeg.toString('base64') } }));
    await t.say('.img kucing astronot');
    expect(t.sent.at(-1)!.content.image).toEqual(jpeg);
    const [url, init] = t.request.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/ai/run/@cf/black-forest-labs/flux-1-schnell`);
    expect(init.headers).toMatchObject({ authorization: 'Bearer token-rahasia-1234567890' });
  });

  it('menolak permintaan seksual tanpa memanggil API atau memotong limit', async () => {
    const t = setup(env);
    for (const prompt of ['.img gadis telanjang', '.img NSFW art', '.img loli']) await t.say(prompt);
    expect(t.request).not.toHaveBeenCalled();
    expect(t.db.social.limitUsed(ANI, dayOf(Date.now(), 'Asia/Jakarta'))).toBe(0);
  });

  it('belum diatur atau gagal: pesan jelas, limit kembali', async () => {
    const t = setup();
    await t.say('.img kucing');
    expect(t.last()).toContain('belum diatur');
    const broken = setup(env, () => new Response('quota', { status: 429 }));
    await broken.say('.img kucing');
    expect(broken.last()).toContain('tidak bisa dihubungi');
    expect(broken.db.social.limitUsed(ANI, dayOf(Date.now(), 'Asia/Jakarta'))).toBe(0);
  });
});

describe('.rpgm', () => {
  const doc = (fileName: string, size = 100) => ({
    documentMessage: { fileName, fileLength: size, caption: '.rpgm translate', mimetype: 'application/zip' },
  });

  it('bawaan khusus pemilik; bisa dibuka untuk semua', async () => {
    const t = setup();
    await t.say('.rpgm status');
    expect(t.last()).toContain('khusus pemilik');
    const open = setup({ RPGM_ACCESS: 'all' });
    await open.say('.rpgm status');
    expect(open.last()).toContain('Tidak ada terjemahan');
  });

  it('menerjemahkan dokumen, mengirim ZIP, melapor, dan membersihkan folder', async () => {
    const t = setup();
    await t.say('.rpgm translate', OWNER, { fromMe: true, chat: ANI, message: doc('Game Saya.zip') });
    await t.rpgm.idle;
    const result = t.sent.find((s) => s.content.document)!;
    expect(result.content.fileName).toBe('Game Saya_id.zip');
    expect(t.last()).toContain('3/3 teks');
    expect(t.texts().join()).toContain('Google/Microsoft');
    expect(await readdir(join(root, 'temp'))).toEqual([]);
  });

  it('menolak bukan ZIP, terlalu besar, bahasa asing, dan disk penuh', async () => {
    const t = setup({ RPGM_MAX_FILE_MB: '1' });
    const run = (text: string, message: object) => t.say(text, OWNER, { fromMe: true, chat: ANI, message });
    await run('.rpgm translate', doc('a.rar'));
    expect(t.last()).toContain('harus .zip');
    await run('.rpgm translate', doc('a.zip', 2 * 1024 * 1024));
    expect(t.last()).toContain('besar');
    await t.say('.rpgm translate jp', OWNER, { fromMe: true, chat: ANI });
    expect(t.last()).toContain('id, en, es, fr, de');
    const full = new RpgmJobs({ tempDir: root, cacheDb: ':memory:', maxBytes: 1000, timeoutMs: 1000, logger, freeBytes: async () => 10 });
    const noop = async () => {};
    await expect(full.start({ user: ANI, fileName: 'a.zip', size: 100, target: 'id', download: async () => Readable.from([]), progress: noop, deliver: noop, reply: noop })).rejects.toThrow('disk');
    expect(full.status()).toContain('Tidak ada');
  });

  it('satu pekerjaan saja; batal menghentikan dan membersihkan', async () => {
    const replies: string[] = [];
    const jobs = new RpgmJobs({
      tempDir: join(root, 'temp2'), cacheDb: ':memory:', maxBytes: 1000, timeoutMs: 60_000, logger,
      translate: (_o, _p, signal) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    });
    const request = { user: ANI, fileName: 'a.zip', size: 10, target: 'id' as const, download: async () => Readable.from([Buffer.from('x')]), progress: async () => {}, deliver: async () => {}, reply: async (x: string) => void replies.push(x) };
    await jobs.start(request);
    await expect(jobs.start(request)).rejects.toThrow('Masih ada');
    expect(() => jobs.cancel(BUDI, false)).toThrow('memulai');
    await new Promise((r) => setTimeout(r, 100));
    jobs.cancel(ANI, false);
    await jobs.idle;
    expect(replies[0]).toContain('dibatalkan');
    expect(jobs.status()).toContain('Tidak ada');
    expect(await readdir(join(root, 'temp2'))).toEqual([]);
  });

  it('mesin: membaca ZIP game RPG Maker, menerjemahkan, dan menulis ulang dengan benar', async () => {
    const ber = (v: number) => (v < 128 ? [v] : [128 | (v >> 7), v & 127]);
    const sized = (b: number[]) => [...ber(b.length), ...b];
    const text = (s: string) => [...Buffer.from(s, 'latin1')];
    // Database mini: chunk 0x15 (kosakata) berisi satu teks.
    const vocabulary = [1, ...sized(text('Hello there')), 0];
    const ldb = Buffer.from([...sized(text('LcfDataBase')), 0x15, ...sized(vocabulary), 0]);
    const lmt = Buffer.from('pohon');
    const entry = (name: string, data: Buffer) =>
      [{ flags: 0, method: 0, time: 0x58210000, raw: new TextEncoder().encode(name), crc: crc32(data), csize: data.length, usize: data.length }, data] as const;
    const items = [entry('Game/RPG_RT.ldb', ldb), entry('Game/RPG_RT.lmt', lmt)];
    const blob = await writeZip(null, items.map((i) => i[0]), new Map(items));
    const input = join(root, 'game.zip');
    const output = join(root, 'out.zip');
    await writeFile(input, Buffer.from(await blob.arrayBuffer()));

    const api = { gtx: async (lines: string[]) => lines.map(() => 'Halo di sana'), edge: async (lines: string[]) => lines };
    const result = await translateGame({ input, output, cacheDb: join(root, 'cache.db'), api });
    expect(result).toMatchObject({ total: 1, translated: 1, failed: 0, files: 1 });
    const { openAsBlob } = await import('node:fs');
    const file = await openAsBlob(output);
    const list = (await readZip(file)) as unknown as { name: string }[];
    const translated = Buffer.from(await unzip(file, list.find((e) => e.name.endsWith('.ldb'))!));
    expect(translated.toString('latin1')).toContain('Halo di sana');
  });
});

describe('stiker dipotong 1:1', () => {
  const size = (webp: Buffer) => ({ width: webp.readUIntLE(24, 3) + 1, height: webp.readUIntLE(27, 3) + 1 });
  const corner = (file: string) =>
    execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: 2 ** 22 })[3];

  it('gambar lebar: dipotong untuk pengguna, utuh untuk stiker reaksi', async () => {
    const wide = join(root, 'wide.png');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=800x300', '-frames:v', '1', wide]);
    for (const [fit, alpha] of [['crop', 255], ['contain', 0]] as const) {
      const data = await imageToSticker('png_pipe', wide, root, AbortSignal.timeout(20_000), fit);
      const file = join(root, `${fit}.webp`);
      await writeFile(file, data);
      expect(corner(file), fit).toBe(alpha);
    }
  });

  it('video lebar jadi animasi persegi penuh', async () => {
    const clip = join(root, 'clip.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=640x360:d=1:r=10', '-pix_fmt', 'yuv420p', clip]);
    const { sticker } = await videoToSticker('mov', clip, root, AbortSignal.timeout(60_000));
    expect(size(sticker)).toEqual({ width: 512, height: 512 });
    const filter = execFileSync('grep', ['-c', 'crop=', 'src/services/sticker/index.ts']).toString().trim();
    expect(Number(filter)).toBeGreaterThan(0);
  }, 90_000);
});
