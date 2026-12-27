import type { Game } from '../../src/services/game/index.js';
import type { WAMessage } from 'baileys';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { createRegistry } from '../../src/commands/index.js';
import { parseConfig } from '../../src/config/env.js';
import { createMessageHandler, isOwnerKey } from '../../src/core/events.js';
import { Database } from '../../src/database/index.js';
import { AiAssistant } from '../../src/services/ai/assistant.js';
import { AiManager } from '../../src/services/ai/manager.js';
import { JobQueue } from '../../src/queue/index.js';
import type { Reactions } from '../../src/services/reactions/index.js';
import type { BotInfo } from '../../src/types/index.js';

const DM = '6289999999999@s.whatsapp.net';
const GROUP = '12036300000000@g.us';

function setup(env: Record<string, string> = {}) {
  const db = new Database(':memory:');
  const registry = createRegistry();
  db.registerCommands(registry.all().map((c) => c.name));
  const send = vi.fn(async () => ({ key: { id: 'sent', remoteJid: DM } }) as WAMessage);
  const info: BotInfo = { version: '1.0.0', status: 'online', messagesProcessed: 0, dependencies: { ffmpeg: true, ytdlp: false } };
  const handler = createMessageHandler({
    config: parseConfig(env, {}),
    db,
    registry,
    info,
    logger: pino({ level: 'silent' }),
    send,
    queue: new JobQueue(1),
    linkPreview: async () => null,
    ai: new AiAssistant(new AiManager([], db, pino({ level: 'silent' })), 'ATRIA'),
    typing: async () => {},
    voiceQueue: new JobQueue(1),
    game: {} as Game,
    gameQueue: new JobQueue(1),
    tts: { synthesize: async () => undefined, close: () => {} },
    reactions: { pick: async () => null } as unknown as Reactions,
    download: async () => {
      throw new Error('tidak dipakai');
    },
  });
  let incoming = 0;
  const run = (text: string, remoteJid = DM, type: 'notify' | 'append' = 'notify') =>
    handler({ type, messages: [{ key: { remoteJid, id: `in-${++incoming}` }, message: { conversation: text } } as WAMessage] });
  const texts = () => (send.mock.calls as unknown as [string, { text: string }][]).map(([, content]) => content.text);
  return { db, registry, send, info, run, texts };
}

describe('handler pesan', () => {
  it('menjalankan .ping dan mengedit hasilnya, lalu mencatat statistik', async () => {
    const t = setup();
    await t.run('.ping');
    expect(t.texts()[1]).toMatch(/\d+ ms/);
    expect(t.db.totals()).toEqual({ users: 1, commands: 1 });
  });

  it('semua command umum membalas dengan teks', async () => {
    const t = setup({ OWNER_NUMBER: '6281234567890' });
    for (const name of ['menu', 'help', 'help p', 'runtime', 'status', 'owner', 'menu all']) await t.run(`.${name}`);
    expect(t.texts()).toHaveLength(7);
    expect(t.texts()[0]).toContain('.menu tools');
    expect(t.texts()[0]).toContain('https://github.com/Munzir32w/ATRIA.git');
    expect(t.texts()[6]).toContain('.owner');
    expect(t.texts()[5]).toContain('wa.me/6281234567890');
  });

  it('menu hanya berisi command yang aktif, command mati ditolak', async () => {
    const t = setup();
    t.db.setEnabled('owner', false);
    await t.run('.menu all');
    await t.run('.owner');
    expect(t.texts()[0]).not.toContain('.owner');
    expect(t.texts()[1]).toContain('dimatikan');
  });

  it('command tak dikenal: balas di chat pribadi, diam di grup', async () => {
    const t = setup();
    await t.run('.zzz', GROUP);
    expect(t.send).not.toHaveBeenCalled();
    await t.run('.zzz');
    expect(t.send).toHaveBeenCalledOnce();
  });

  it('mengabaikan pesan offline/kiriman sendiri, status, dan teks biasa', async () => {
    const t = setup();
    await t.run('.ping', DM, 'append');
    await t.run('.ping', 'status@broadcast');
    await t.run('halo');
    expect(t.send).not.toHaveBeenCalled();
  });

  it('menolak command owner dari orang lain', async () => {
    const t = setup();
    const secret = vi.fn(async () => {});
    t.registry.register({ name: 'rahasia', category: 'GENERAL', description: '-', permission: 'owner', run: secret });
    await t.run('.rahasia');
    expect(secret).not.toHaveBeenCalled();
  });

  it('error di satu command dibalas ramah, tidak menjatuhkan bot', async () => {
    const t = setup();
    t.registry.register({
      name: 'boom',
      category: 'GENERAL',
      description: '-',
      permission: 'all',
      run: async () => {
        throw new Error('x');
      },
    });
    await t.run('.boom');
    expect(t.texts()[0]).toMatch(/^Yahh/);
    t.send.mockRejectedValue(new Error('koneksi putus'));
    await expect(t.run('.ping')).resolves.toBeUndefined();
  });

  it('mengenali owner lewat nomor, termasuk pesan beralamat LID', () => {
    const owner = '6281234567890';
    expect(isOwnerKey({ remoteJid: `${owner}@s.whatsapp.net` }, owner)).toBe(true);
    expect(isOwnerKey({ remoteJid: '111@lid', remoteJidAlt: `${owner}@s.whatsapp.net` }, owner)).toBe(true);
    expect(isOwnerKey({ remoteJid: GROUP, participant: '111@lid', participantAlt: `${owner}@s.whatsapp.net` }, owner)).toBe(true);
    expect(isOwnerKey({ remoteJid: GROUP, participant: DM }, owner)).toBe(false);
    expect(isOwnerKey({ remoteJid: `${owner}@lid` }, owner)).toBe(false);
    expect(isOwnerKey({ remoteJid: DM }, undefined)).toBe(false);
  });
});
