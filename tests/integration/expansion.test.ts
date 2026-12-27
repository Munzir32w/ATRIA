import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { GroupMetadata, WAMessage, WAMessageKey } from 'baileys';
import { pino } from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRegistry } from '../../src/commands/index.js';
import { parseConfig } from '../../src/config/env.js';
import { createMessageHandler } from '../../src/core/events.js';
import { Database } from '../../src/database/index.js';
import { JobQueue } from '../../src/queue/index.js';
import { AiAssistant } from '../../src/services/ai/assistant.js';
import type { AiManager } from '../../src/services/ai/manager.js';
import { AtriaPlay } from '../../src/services/atria-play/client.js';
import { gameAnswers } from '../../src/services/game/answers.js';
import { Game } from '../../src/services/game/index.js';
import { bank, compatibility, expiredText, mathQuestion, suitResult } from '../../src/services/game/play.js';
import { Sessions } from '../../src/services/game/sessions.js';
import type { GroupApi } from '../../src/services/group/actions.js';
import { GroupDirectory } from '../../src/services/group/directory.js';
import { greetMembers } from '../../src/services/group/members.js';
import { groupProtection, linkHosts } from '../../src/services/group/protection.js';
import type { Reactions } from '../../src/services/reactions/index.js';
import { afkWatch, recordActivity } from '../../src/services/social/index.js';
import { calculate } from '../../src/services/utility/calc.js';
import { qrPng, readQr } from '../../src/services/utility/qr.js';
import { deliverReminders } from '../../src/services/utility/reminders.js';
import { dayOf, reminderTime } from '../../src/services/utility/time.js';
import { publicUrl } from '../../src/services/utility/web.js';
import type { RpgmJobs } from '../../src/services/rpgm/job.js';
import type { AniList } from '../../src/services/waifu/anilist.js';
import type { Claims } from '../../src/services/waifu/claims.js';
import type { Features } from '../../src/types/index.js';

const BANKS = fileURLToPath(new URL('../../assets/games', import.meta.url));
const GROUP = '12036300000000@g.us';
const pn = (n: number) => `628200000000${n}@s.whatsapp.net`;
const [ADMIN, ANI, BUDI, BOT] = [pn(1), pn(2), pn(3), pn(9)];
const logger = pino({ level: 'silent' });
let root: string;

beforeAll(async () => void (root = await mkdtemp(join(tmpdir(), 'atria-exp-'))));
afterAll(async () => rm(root, { recursive: true, force: true }));
afterEach(() => vi.useRealTimers());

function setup(options: { botAdmin?: boolean; web?: (url: string, init?: RequestInit) => Response | Promise<Response>; media?: Buffer } = {}) {
  const db = new Database(':memory:');
  const registry = createRegistry();
  db.registerCommands(registry.all().map((c) => c.name));
  const sent: { chat: string; content: any }[] = [];
  const send = async (chat: string, content: any) => {
    sent.push({ chat, content });
    return { key: { id: `s${sent.length}` } } as WAMessage;
  };
  const metadata = {
    id: GROUP,
    subject: 'Grup Coba',
    creation: 1_700_000_000,
    participants: [
      { id: ADMIN, admin: 'admin' },
      { id: ANI },
      { id: BUDI },
      { id: BOT, admin: options.botAdmin === false ? null : 'admin' },
    ],
  } as GroupMetadata;
  const groups = new GroupDirectory(async () => metadata);
  const groupApi = {
    participants: vi.fn(async (_j: string, ids: string[]) => ids.map((_, i) => ({ status: i ? '403' : '200' }))),
    subject: vi.fn(async () => {}),
    description: vi.fn(async () => {}),
    setting: vi.fn(async () => {}),
    inviteCode: vi.fn(async () => 'KODE'),
    revoke: vi.fn(async () => 'BARU'),
  } satisfies GroupApi;
  const request = vi.fn(async (url: unknown, init?: RequestInit) => (options.web ?? (() => new Response('', { status: 500 })))(String(url), init));
  const sessions = new Sessions((chat, session) => void send(chat, { text: expiredText(session) }));
  const self = () => ({ id: BOT });
  const userId = async (jid: string) => jid;
  const prefix = () => '.';
  const features: Features = {
    groups, groupApi, sessions, self, userId, cooldowns: new Map(), request: request as unknown as typeof fetch, bankDir: BANKS,
    anilist: {} as AniList, claims: {} as Claims, rpgm: {} as RpgmJobs,
  };
  const chat = vi.fn(async (_system: string, messages: { content: string }[]) => ({ text: `hasil: ${messages.at(-1)!.content}` }));
  const handler = createMessageHandler({
    config: parseConfig({ TEMP_DIR: join(root, 'temp'), AI_PROVIDERS: 'groq', AI_GROQ_API_KEY: 'kunci-groq' }, {}),
    db,
    registry,
    info: { version: '1', status: 'online', messagesProcessed: 0, dependencies: { ffmpeg: true, ytdlp: false } },
    logger,
    send,
    download: async () => Readable.from([options.media ?? Buffer.from('x')]),
    queue: new JobQueue(2),
    voiceQueue: new JobQueue(1),
    gameQueue: new JobQueue(1),
    game: new Game(db.game, new AtriaPlay(undefined, logger)),
    linkPreview: async () => null,
    ai: new AiAssistant({ configured: true, chat } as unknown as AiManager, 'ATRIA'),
    tts: { synthesize: async () => Promise.reject(new Error('belum dipasang')), close() {} },
    reactions: {} as Reactions,
    typing: async () => {},
    self,
    groups,
    features,
    now: (() => { let n = 0; return () => (n += 60_000); })(),
    middlewares: [
      groupProtection({ store: db.group, groups, api: groupApi, send, self, logger }),
      afkWatch({ store: db.social, send, self, userId, prefix, logger }),
      gameAnswers({ sessions, store: db.social, send, timezone: 'Asia/Jakarta', prefix }),
    ],
    onCommand: (id) => recordActivity(db.social, id, 'Asia/Jakarta'),
  });
  let n = 0;
  const say = (text: string, from = ANI, extra: { mention?: string[]; quoted?: object; key?: Partial<WAMessageKey>; chat?: string } = {}) => {
    const contextInfo = { ...(extra.mention && { mentionedJid: extra.mention }), ...extra.quoted };
    const where = extra.chat ?? GROUP;
    const key = { id: `m${++n}`, remoteJid: where, ...(where === GROUP && { participant: from }), ...extra.key };
    const message = Object.keys(contextInfo).length ? { extendedTextMessage: { text, contextInfo } } : { conversation: text };
    return handler({ type: 'notify', messages: [{ key, message, pushName: 'Nama' } as WAMessage] });
  };
  const texts = () => sent.flatMap((s) => (s.content.text ? [s.content.text as string] : []));
  const last = () => texts().at(-1) ?? '';
  return { db, say, sent, texts, last, groupApi, request, sessions, send, groups, self, chat };
}

describe('manajemen grup', () => {
  it('tagall dan hidetag hanya admin, dengan jeda', async () => {
    const t = setup();
    await t.say('.tagall', ANI);
    expect(t.last()).toContain('khusus admin');
    await t.say('.tagall rapat', ADMIN);
    expect(t.sent.at(-1)!.content.mentions).toHaveLength(4);
    expect(t.last()).toContain('rapat');
    await t.say('.hidetag lagi', ADMIN);
    expect(t.last()).toContain('tunggu semenit');
  });

  it('kick, promote, dan add; pemilik bot dan akun bot dilindungi', async () => {
    const t = setup();
    await t.say('.kick', ADMIN, { mention: [BUDI] });
    expect(t.groupApi.participants).toHaveBeenLastCalledWith(GROUP, [BUDI], 'remove');
    await t.say('.kick', ADMIN, { mention: [BOT] });
    expect(t.last()).toContain('pemilikku');
    await t.say('.promote', ADMIN, { quoted: { participant: ANI, quotedMessage: { conversation: 'hai' } } });
    expect(t.groupApi.participants).toHaveBeenLastCalledWith(GROUP, [ANI], 'promote');
    await t.say('.add 0812 3456 7890, +62 811-111-2222', ADMIN);
    expect(t.groupApi.participants).toHaveBeenLastCalledWith(GROUP, ['6281234567890@s.whatsapp.net', '628111112222@s.whatsapp.net'], 'add');
    expect(t.last()).toContain('ditambahkan');
    expect(t.last()).toContain('privasinya');
  });

  it('pengaturan grup dan link', async () => {
    const t = setup();
    for (const c of ['.mute', '.unmute', '.setname Baru', '.setdesc Isi', '.linkgroup', '.revoke', '.groupinfo']) await t.say(c, ADMIN);
    expect(t.groupApi.setting.mock.calls).toEqual([[GROUP, 'announcement'], [GROUP, 'not_announcement']]);
    expect(t.groupApi.subject).toHaveBeenCalledWith(GROUP, 'Baru');
    expect(t.texts()).toContain('https://chat.whatsapp.com/KODE');
    expect(t.last()).toContain('Grup Coba');
    const plain = setup({ botAdmin: false });
    await plain.say('.mute', ADMIN);
    expect(plain.last()).toContain('jadi admin');
    expect(plain.groupApi.setting).not.toHaveBeenCalled();
  });

  it('antilink: hapus, kecuali domain yang diizinkan dan admin; mode kick', async () => {
    const t = setup();
    await t.say('cek https://jahat.example', ANI);
    expect(t.sent).toHaveLength(0); // mati secara bawaan
    await t.say('.antilink on', ADMIN);
    await t.say('.antilink allow youtube.com', ADMIN);
    const before = t.sent.length;
    await t.say('nonton https://www.youtube.com/watch?v=1', ANI);
    await t.say('cek situs.com', ADMIN);
    expect(t.sent).toHaveLength(before);
    await t.say('gabung chat.whatsapp.com/abc', ANI);
    expect(t.sent[before]!.content.delete).toMatchObject({ participant: ANI });
    await t.say('.antilink kick', ADMIN);
    await t.say('jahat.example.com/x', BUDI);
    expect(t.groupApi.participants).toHaveBeenLastCalledWith(GROUP, [BUDI], 'remove');
    expect(linkHosts('versi 1.5 dan file.ts, harga 2.000')).toEqual([]);
    const started = Date.now();
    linkHosts('a.'.repeat(32_000));
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('antispam: pesan berlebih dihapus, peringatan sekali', async () => {
    const t = setup();
    await t.say('.antispam on 3 10', ADMIN);
    const before = t.sent.length;
    for (let i = 0; i < 6; i++) await t.say(`halo ${i}`, ANI);
    const actions = t.sent.slice(before).map((s) => (s.content.delete ? 'hapus' : 'pesan'));
    expect(actions).toEqual(['hapus', 'pesan', 'hapus', 'hapus']);
  });

  it('welcome dan goodbye hanya kalau dinyalakan', async () => {
    const t = setup();
    const deps = { store: t.db.group, metadata: (j: string) => t.groups.get(j), send: t.send, self: t.self, logger };
    await greetMembers(deps, { id: GROUP, participants: [{ id: ANI }], action: 'add' });
    expect(t.sent).toHaveLength(0);
    await t.say('.welcome on', ADMIN);
    await t.say('.welcome set Halo {user}, ini {grup} ({jumlah})', ADMIN);
    await greetMembers(deps, { id: GROUP, participants: [{ id: ANI }, BOT], action: 'add' });
    expect(t.last()).toBe('Halo @6282000000002, ini Grup Coba (4)');
    expect(t.sent.at(-1)!.content.mentions).toEqual([ANI]);
    const count = t.sent.length;
    await greetMembers(deps, { id: GROUP, participants: [ANI], action: 'remove' });
    expect(t.sent).toHaveLength(count);
  });
});

describe('utilitas', () => {
  it('kalkulator tanpa eval', () => {
    expect(calculate('(2+3)*4^2')).toBe(80);
    expect(calculate('-2^2 + sqrt(16)')).toBe(0);
    expect(calculate('2,5 x 4 : 2')).toBe(5);
    expect(calculate('0.1+0.2')).toBe(0.3);
    for (const bad of ['1/0', '2+', 'process.exit()', '(1', '1 2)', '-'.repeat(80) + '1']) expect(() => calculate(bad)).toThrow();
  });

  it('hanya link publik yang diteruskan', () => {
    expect(publicUrl('example.com/a?b=1')).toBe('https://example.com/a?b=1');
    for (const bad of ['http://localhost:3000', 'http://127.0.0.1', 'http://192.168.1.1', 'http://2130706433', 'http://[::1]/', 'file:///etc/passwd', 'ftp://a.com', 'http://u:p@a.com', 'http://router.local', 'abc']) {
      expect(() => publicUrl(bad), bad).toThrow();
    }
  });

  it('waktu pengingat', () => {
    const now = Date.UTC(2026, 11, 27, 3, 0); // 10:00 WIB
    expect(reminderTime('10m', now, 'Asia/Jakarta')).toBe(now + 600_000);
    expect(reminderTime('1j30m', now, 'Asia/Jakarta')).toBe(now + 5_400_000);
    expect(reminderTime('14:30', now, 'Asia/Jakarta')).toBe(now + 4.5 * 3_600_000);
    expect(reminderTime('09:00', now, 'Asia/Jakarta')).toBe(now + 23 * 3_600_000);
    for (const bad of ['31d', '0m', 'besok', '25:00', '10']) expect(reminderTime(bad, now, 'Asia/Jakarta'), bad).toBeNull();
  });

  it('pengingat terkirim sekali, tetap ada kalau gagal', async () => {
    const t = setup();
    await t.say('.remind 10m beli susu', ANI);
    expect(t.last()).toContain('Pengingat #1');
    const later = Date.now() + 11 * 60_000;
    await deliverReminders(t.db.social, async () => Promise.reject(new Error('offline')), logger, later);
    expect(t.db.social.reminders(ANI)).toHaveLength(1);
    await deliverReminders(t.db.social, t.send, logger, later);
    expect(t.last()).toContain('beli susu');
    expect(t.db.social.reminders(ANI)).toHaveLength(0);
    await t.say('.remind hapus 1', BUDI);
    expect(t.last()).toContain('tidak ada');
  });

  it('QR dibuat lalu dibaca kembali', async () => {
    const file = join(root, 'qr.png');
    await writeFile(file, qrPng('ATRIA ✨ https://example.com'));
    expect(await readQr('png_pipe', file, root, AbortSignal.timeout(20_000))).toBe('ATRIA ✨ https://example.com');
    const t = setup({ media: await readFile(file) });
    await t.say('.readqr', ANI, { quoted: { stanzaId: 'q', participant: BUDI, quotedMessage: { imageMessage: {} } } });
    expect(t.last()).toContain('https://example.com');
  });

  it('cuaca, pemendek, screenshot, unggah, dan stt memakai layanan luar dengan benar', async () => {
    const image = qrPng('x');
    const voice = await readFile(new URL('../../assets/voice/atria.wav', import.meta.url));
    const t = setup({
      media: voice,
      web: (url) => {
        if (url.includes('geocoding')) return Response.json({ results: [{ name: 'Bandung', latitude: -6.9, longitude: 107.6, country: 'Indonesia' }] });
        if (url.includes('forecast')) {
          return Response.json({
            current: { temperature_2m: 24, relative_humidity_2m: 80, weather_code: 61, wind_speed_10m: 5 },
            daily: { time: ['2026-12-27'], weather_code: [3], temperature_2m_max: [27], temperature_2m_min: [20], precipitation_probability_max: [40] },
          });
        }
        if (url.includes('is.gd')) return new Response('https://is.gd/abc');
        if (url.includes('thum.io')) return new Response(new Uint8Array(image));
        if (url.includes('litterbox')) return new Response('https://litter.catbox.moe/a.wav');
        return Response.json({ text: 'halo dunia' });
      },
    });
    const audio = { quoted: { stanzaId: 'q', participant: BUDI, quotedMessage: { audioMessage: {} } } };
    await t.say('.weather Bandung');
    expect(t.last()).toContain('hujan');
    await t.say('.shortlink example.com/panjang');
    expect(t.last()).toBe('https://is.gd/abc');
    await t.say('.ssweb example.com');
    expect(t.sent.at(-1)!.content.image).toEqual(image);
    await t.say('.tourl', ANI, audio);
    expect(t.last()).toContain('24 jam');
    await t.say('.stt', ANI, audio);
    expect(t.last()).toBe('📝 halo dunia');
    const [url, init] = t.request.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toContain('api.groq.com');
    expect(init.headers).toEqual({ authorization: 'Bearer kunci-groq' });
  });

  it('layanan gagal: pesan ramah; translate lewat penyedia AI; tts tanpa model', async () => {
    const t = setup();
    await t.say('.shortlink example.com');
    expect(t.last()).toContain('tidak bisa dihubungi');
    await t.say('.translate en selamat pagi');
    expect(t.last()).toBe('hasil: selamat pagi');
    expect(t.chat.mock.calls[0]![0]).toContain('"en"');
    await t.say('.tts halo');
    expect(t.last()).toContain('setup-tts');
    await t.say('.calc 2+2');
    expect(t.last()).toBe('🧮 2+2 = 4');
  });
});

describe('game', () => {
  it('bank soal valid dan matematika benar', async () => {
    for (const name of ['truth', 'dare', 'fact', 'quote', 'joke', 'motivation']) expect((await bank(BANKS, name, 'texts')).length).toBeGreaterThan(9);
    for (const name of ['quiz', 'family100']) expect((await bank(BANKS, name, 'questions')).length).toBeGreaterThan(9);
    for (let i = 0; i < 50; i++) {
      const { q, a } = mathQuestion();
      expect(calculate(q.replace(' = ?', ''))).toBe(Number(a[0]));
    }
    expect([suitResult('batu', 'gunting'), suitResult('batu', 'kertas'), suitResult('batu', 'batu')]).toEqual(['menang', 'kalah', 'seri']);
    expect(compatibility(ANI, BUDI)).toBe(compatibility(BUDI, ANI));
  });

  it('kuis: satu sesi per chat, jawaban benar dapat hadiah', async () => {
    const t = setup();
    await t.say('.mathquiz', ANI);
    const [, a, op, b] = /❓ (\d+) (\S) (\d+)/.exec(t.last())!;
    await t.say('.quiz', BUDI);
    expect(t.last()).toContain('Masih ada permainan');
    await t.say('999999', BUDI);
    await t.say(String(calculate(`${a}${op}${b}`)), BUDI);
    expect(t.last()).toContain('Benar');
    expect(t.db.social.profile(BUDI).balance).toBe(5_00);
    expect(t.sessions.get(GROUP)).toBeUndefined();
  });

  it('waktu habis membuka jawaban; nyerah menutup sesi', async () => {
    const t = setup();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await t.say('.quiz');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.last()).toContain('Waktu habis');
    await t.say('.family100');
    await t.say('.family100 nyerah');
    expect(t.sessions.get(GROUP)).toBeUndefined();
  });

  it('family100 sampai semua terjawab', async () => {
    const t = setup();
    await t.say('.family100');
    const session = t.sessions.get(GROUP)!;
    if (session.kind !== 'family100') throw new Error('sesi salah');
    for (const answer of session.answers) await t.say(answer.toUpperCase() + '!', ANI);
    expect(t.last()).toContain('Semua terjawab');
    expect(t.db.social.profile(ANI).balance).toBe(session.answers.length * 3_00);
  });

  it('tic-tac-toe: tantangan, giliran, menang', async () => {
    const t = setup();
    await t.say('.tictactoe', ANI, { mention: [BUDI] });
    await t.say('.tictactoe terima', ANI);
    expect(t.last()).toContain('yang ditantang');
    await t.say('.tictactoe terima', BUDI);
    await t.say('1', BUDI); // bukan gilirannya
    for (const [who, cell] of [[ANI, 1], [BUDI, 4], [ANI, 2], [BUDI, 2], [BUDI, 5], [ANI, 3]] as const) await t.say(String(cell), who);
    expect(t.texts()).toContain('Kotak itu sudah terisi~');
    expect(t.last()).toContain('menang');
    expect(t.db.social.profile(ANI).balance).toBe(15_00);
    expect(t.sessions.get(GROUP)).toBeUndefined();
  });

  it('koin permainan dibatasi per hari', () => {
    const t = setup();
    let paid = 0;
    for (let i = 0; i < 30; i++) paid += t.db.social.reward(ANI, 10_00, 1, '2026-12-27');
    expect(paid).toBe(200_00);
    expect(t.db.social.reward(ANI, 10_00, 1, '2026-12-28')).toBe(10_00);
  });
});

describe('sosial', () => {
  it('daily sekali sehari, streak per hari, lencana', async () => {
    const t = setup();
    const day = 86_400_000;
    const start = Date.UTC(2026, 0, 1, 5);
    for (let i = 0; i < 7; i++) recordActivity(t.db.social, ANI, 'Asia/Jakarta', start + i * day);
    recordActivity(t.db.social, ANI, 'Asia/Jakarta', start + 6 * day + 1000);
    expect(t.db.social.profile(ANI).streak).toBe(7);
    recordActivity(t.db.social, ANI, 'Asia/Jakarta', start + 9 * day);
    expect(t.db.social.profile(ANI).streak).toBe(1);
    await t.say('.daily');
    expect(t.last()).toContain('🪙55.00');
    await t.say('.daily');
    expect(t.last()).toContain('sudah diambil');
    expect(t.db.social.claimDaily(ANI, dayOf(Date.now() + day, 'Asia/Jakarta'), 1, 1)).toBe(true);
    t.db.social.addBadge(ANI, '🥉 Rajin Seminggu', 1);
    await t.say('.tas');
    expect(t.last()).toContain('Lencana: 🥉');
  });

  it('XP dibatasi satu kali per menit', () => {
    const t = setup();
    for (const at of [100_000, 100_500, 159_000, 161_000]) recordActivity(t.db.social, ANI, 'Asia/Jakarta', at);
    expect(t.db.social.profile(ANI).xp).toBe(10);
  });

  it('rep sekali sehari dan tidak untuk diri sendiri; profil, level, top', async () => {
    const t = setup();
    await t.say('.rep', ANI, { mention: [ANI] });
    expect(t.last()).toContain('diri sendiri');
    await t.say('.rep', ANI, { mention: [BUDI] });
    await t.say('.rep', ANI, { mention: [ADMIN] });
    expect(t.last()).toContain('sudah memberi rep');
    expect(t.db.social.profile(BUDI).rep).toBe(1);
    await t.say('.profile', ADMIN, { mention: [BUDI] });
    expect(t.last()).toContain('Rep: 1');
    await t.say('.rank');
    expect(t.last()).toContain('Level 1');
    await t.say('.top xp');
    expect(t.last()).toContain('XP terbanyak');
  });

  it('AFK: diberi tahu saat dicari, hilang saat kirim pesan', async () => {
    const t = setup();
    await t.say('.afk makan siang', ANI);
    await t.say('woi', BUDI, { mention: [ANI] });
    expect(t.last()).toContain('sedang AFK');
    expect(t.last()).toContain('makan siang');
    const count = t.sent.length;
    await t.say('woi lagi', BUDI, { mention: [ANI] });
    expect(t.sent).toHaveLength(count);
    await t.say('aku balik', ANI);
    expect(t.last()).toContain('Selamat datang kembali');
    expect(t.db.social.afk(ANI)).toBeUndefined();
  });

  it('pemilik AFK: chat pribadi dibalas, pesannya sendiri mengakhiri AFK', async () => {
    const t = setup();
    await t.say('.afk', ANI, { chat: ANI, key: { fromMe: true } });
    await t.say('halo?', BUDI, { chat: BUDI });
    expect(t.last()).toContain('sedang AFK');
    await t.say('iya', BOT, { chat: BUDI, key: { fromMe: true } });
    expect(t.db.social.afk(BOT)).toBeUndefined();
  });

  it('semua command punya help, dan menu memuat delapan kategori', async () => {
    const t = setup();
    for (const command of createRegistry().all()) expect(command.description.length).toBeGreaterThan(3);
    await t.say('.menu all', ADMIN, { key: { fromMe: true } });
    for (const label of ['GENERAL', 'AI', 'DOWNLOADER', 'STICKER', 'GROUP MANAGEMENT', 'UTILITIES', 'GAMES', 'SOCIAL']) expect(t.last()).toContain(label);
  });
});
