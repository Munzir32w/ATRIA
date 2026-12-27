import type { Game } from '../../src/services/game/index.js';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { GroupMetadata, WAMessage, WAMessageKey } from 'baileys';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { createRegistry } from '../../src/commands/index.js';
import { parseConfig } from '../../src/config/env.js';
import { createMessageHandler, type HandlerDeps } from '../../src/core/events.js';
import { resolveUserId } from '../../src/core/identity.js';
import { createRateLimiter } from '../../src/core/rate-limit.js';
import { Database } from '../../src/database/index.js';
import { JobQueue } from '../../src/queue/index.js';
import { AiAssistant } from '../../src/services/ai/assistant.js';
import { AiManager } from '../../src/services/ai/manager.js';
import { GroupDirectory } from '../../src/services/group/directory.js';
import type { Reactions } from '../../src/services/reactions/index.js';
import type { Command } from '../../src/types/index.js';

const GROUP = '12036300000000@g.us';
const MEMBER = '111@lid';
const ADMIN = '222@lid';
const BOT = '6281000000000@s.whatsapp.net';

const metadata = (botAdmin: boolean) =>
  ({
    id: GROUP,
    participants: [
      { id: MEMBER },
      { id: ADMIN, phoneNumber: '6282000000000@s.whatsapp.net', admin: 'admin' },
      { id: '999@lid', phoneNumber: BOT, admin: botAdmin ? 'admin' : null },
    ],
  }) as GroupMetadata;

function setup(extra: Partial<HandlerDeps> = {}) {
  const db = new Database(':memory:');
  const run = vi.fn(async () => {});
  const registry = createRegistry();
  const command = (name: string, more: Partial<Command>): Command => ({
    name,
    category: 'GROUP',
    description: '-',
    permission: 'all',
    run,
    ...more,
  });
  registry.register(command('khususadmin', { permission: 'admin' }), command('butuhbot', { botAdmin: true }), command('digrup', { groupOnly: true }));
  db.registerCommands(registry.all().map((c) => c.name));
  const send = vi.fn(async (..._args: unknown[]) => ({ key: { id: 'sent' } }) as WAMessage);
  const logger = pino({ level: 'silent' });
  const handler = createMessageHandler({
    config: parseConfig({}, {}),
    db,
    registry,
    info: { version: '1', status: 'online', messagesProcessed: 0, dependencies: { ffmpeg: true, ytdlp: false } },
    logger,
    send,
    queue: new JobQueue(1),
    voiceQueue: new JobQueue(1),
    game: {} as Game,
    gameQueue: new JobQueue(1),
    linkPreview: async () => null,
    ai: new AiAssistant(new AiManager([], db, logger), 'ATRIA'),
    tts: { synthesize: async () => undefined, close: () => {} },
    reactions: { pick: async () => null } as unknown as Reactions,
    typing: async () => {},
    download: async () => {
      throw new Error('tidak dipakai');
    },
    self: () => ({ id: '6281000000000:7@s.whatsapp.net' }),
    ...extra,
  });
  let n = 0;
  const say = (text: string, key: Partial<WAMessageKey> = { remoteJid: GROUP, participant: MEMBER }) =>
    handler({ type: 'notify', messages: [{ key: { id: `m${++n}`, ...key }, message: { conversation: text } } as WAMessage] });
  const texts = () => send.mock.calls.map((c) => (c[1] as { text?: string }).text ?? '');
  return { db, run, say, texts, registry };
}

describe('identitas pengguna', () => {
  const none = async () => null;
  const self = { id: '6281000000000:7@s.whatsapp.net' };

  it('mengutamakan nomor telepon daripada LID', async () => {
    const pn = '6282000000000@s.whatsapp.net';
    expect(await resolveUserId({ remoteJid: GROUP, participant: ADMIN, participantAlt: pn }, self, none)).toBe(pn);
    expect(await resolveUserId({ remoteJid: GROUP, participant: ADMIN }, self, async () => '6282000000000:3@s.whatsapp.net')).toBe(pn);
    expect(await resolveUserId({ remoteJid: GROUP, participant: ADMIN }, self, none)).toBe(ADMIN);
  });

  it('pesan sendiri di chat pribadi tidak dihitung sebagai lawan bicara', async () => {
    expect(await resolveUserId({ remoteJid: '6289@s.whatsapp.net', fromMe: true }, self, none)).toBe(BOT);
  });
});

describe('izin command grup', () => {
  const groups = (botAdmin = true) => new GroupDirectory(async () => metadata(botAdmin));

  it('admin grup lolos, anggota biasa ditolak, chat pribadi ditolak', async () => {
    const t = setup({ groups: groups() });
    await t.say('.khususadmin');
    await t.say('.digrup', { remoteJid: '6289@s.whatsapp.net' });
    expect(t.run).not.toHaveBeenCalled();
    expect(t.texts()).toEqual([expect.stringContaining('admin grup'), expect.stringContaining('di grup')]);
    await t.say('.khususadmin', { remoteJid: GROUP, participant: ADMIN });
    await t.say('.digrup');
    expect(t.run).toHaveBeenCalledTimes(2);
  });

  it('bot harus admin, juga untuk pemilik', async () => {
    const t = setup({ groups: groups(false) });
    await t.say('.butuhbot', { remoteJid: GROUP, participant: MEMBER, fromMe: true });
    expect(t.texts()[0]).toContain('Aku harus jadi admin');
    const ok = setup({ groups: groups(true) });
    await ok.say('.butuhbot');
    expect(ok.run).toHaveBeenCalledOnce();
  });

  it('info grup gagal diambil: ditolak, tidak disimpan di cache', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(metadata(true));
    const t = setup({ groups: new GroupDirectory(fetch) });
    await t.say('.butuhbot');
    expect(t.run).not.toHaveBeenCalled();
    await t.say('.butuhbot');
    await t.say('.butuhbot');
    expect(t.run).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('help menyebut izin, menu per kategori', async () => {
    const t = setup({ groups: groups() });
    await t.say('.help khususadmin');
    await t.say('.menu group');
    expect(t.texts()[0]).toContain('Izin: admin grup');
    expect(t.texts()[1]).toContain('GROUP MANAGEMENT');
    expect(t.texts()[1]).not.toContain('.ttdl');
  });
});

describe('batas command dan middleware', () => {
  it('memperingatkan sekali lalu diam, sampai jendelanya lewat', () => {
    let now = 0;
    const limit = createRateLimiter(() => now);
    for (let i = 0; i < 10; i++) expect(limit('a')).toBe('ok');
    expect([limit('a'), limit('a'), limit('b')]).toEqual(['warn', 'drop', 'ok']);
    now = 30_000;
    expect(limit('a')).toBe('ok');
  });

  it('dipasang di handler, pemilik tidak dibatasi', async () => {
    const t = setup();
    for (let i = 0; i < 14; i++) await t.say('.digrup');
    expect(t.run).toHaveBeenCalledTimes(10);
    expect(t.texts()).toHaveLength(1);
    for (let i = 0; i < 12; i++) await t.say('.digrup', { remoteJid: GROUP, participant: MEMBER, fromMe: true });
    expect(t.run).toHaveBeenCalledTimes(22);
  });

  it('middleware melihat pesan biasa dan bisa menghentikan command', async () => {
    const seen: string[] = [];
    const t = setup({ middlewares: [async ({ text }) => (seen.push(text), text === '.digrup')] });
    await t.say('obrolan biasa');
    await t.say('.digrup');
    expect(seen).toEqual(['obrolan biasa', '.digrup']);
    expect(t.run).not.toHaveBeenCalled();
  });
});

describe('migrasi database', () => {
  it('database lama tanpa nomor versi: data utuh, ada salinan, hanya sekali', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'atria-db-'));
    const path = join(dir, 'atria.db');
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO settings VALUES ('PREFIX', '!')`);
    old.close();
    const db = new Database(path);
    expect(db.getSetting('PREFIX')).toBe('!');
    db.close();
    new Database(path).close();
    expect((await readdir(dir)).filter((n) => n.endsWith('.bak'))).toEqual(['atria.db.v0.bak']);
    const check = new DatabaseSync(path);
    expect(check.prepare('PRAGMA user_version').get()!.user_version).toBe(3);
    check.close();
    await rm(dir, { recursive: true, force: true });
  });
});
