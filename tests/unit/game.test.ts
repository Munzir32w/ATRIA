import type { WAMessage } from 'baileys';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { createRegistry } from '../../src/commands/index.js';
import { displayName } from '../../src/commands/game/index.js';
import { parseConfig } from '../../src/config/env.js';
import { createMessageHandler } from '../../src/core/events.js';
import { Database } from '../../src/database/index.js';
import { JobQueue } from '../../src/queue/index.js';
import { AiAssistant } from '../../src/services/ai/assistant.js';
import { AiManager } from '../../src/services/ai/manager.js';
import { AtriaPlay, BASE_URL } from '../../src/services/atria-play/client.js';
import { Game } from '../../src/services/game/index.js';
import { level, RULES } from '../../src/services/game/rules.js';
import type { Reactions } from '../../src/services/reactions/index.js';

const ANI = '6281000000001@s.whatsapp.net';
const BUDI = '6281000000002@s.whatsapp.net';
const FISH = {
  name: 'Sunburst', rarity: 'Uncommon', habitat: 'Coral Reef', size: 19.44, weight: 3.65, sell_price: 23.09,
  url: `${BASE_URL}/result/abc`,
};
const PET = { name: 'Momo', category: 'Cat', url: `${BASE_URL}/result/pet` };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function setup(request?: typeof fetch) {
  const db = new Database(':memory:');
  const logger = pino({ level: 'silent' });
  const clock = { now: 1_000_000_000 };
  const api = vi.fn(
    request ??
      (async (url: unknown) => {
        if (String(url).endsWith('/public/fish')) return json([{ name: 'Sunburst' }, { name: 'Frostscale' }]);
        return json(String(url).endsWith('/gacha') ? PET : FISH);
      }),
  );
  const game = new Game(db.game, new AtriaPlay('rahasia', logger, api as typeof fetch), () => clock.now);
  const registry = createRegistry();
  db.registerCommands(registry.all().map((c) => c.name));
  const send = vi.fn(async (..._args: unknown[]) => ({ key: { id: 'sent' } }) as WAMessage);
  const linkPreview = vi.fn(async (_link: string) => null);
  let handlerClock = 0;
  const handler = createMessageHandler({
    config: parseConfig({}, {}),
    db,
    registry,
    info: { version: '1', status: 'online', messagesProcessed: 0, dependencies: { ffmpeg: true, ytdlp: false } },
    logger,
    send,
    queue: new JobQueue(1),
    voiceQueue: new JobQueue(1),
    game,
    gameQueue: new JobQueue(3),
    linkPreview,
    ai: new AiAssistant(new AiManager([], db, logger), 'ATRIA'),
    tts: { synthesize: async () => undefined, close: () => {} },
    reactions: { pick: async () => null } as unknown as Reactions,
    typing: async () => {},
    download: async () => {
      throw new Error('tidak dipakai');
    },
    now: () => (handlerClock += 60_000), // batas command tidak ikut diuji di sini
  });
  let n = 0;
  const say = (text: string, from = ANI, pushName = 'Ani') =>
    handler({ type: 'notify', messages: [{ key: { id: `g${++n}`, remoteJid: from }, pushName, message: { conversation: text } } as WAMessage] });
  const texts = () => send.mock.calls.map((c) => (c[1] as { text: string }).text);
  const last = () => texts().at(-1)!;
  const give = (player: string, cents: number) => {
    db.game.player(player);
    db.game.addCatch(player, { ...fishRow, price: cents }, 0);
    db.game.sell(player, null, 0);
  };
  const fishRow = { name: 'Sunburst', rarity: null, habitat: null, size: null, weight: null, price: 100, url: FISH.url };
  return { db, game, clock, api, say, texts, last, linkPreview, give, fishRow };
}

describe('mancing', () => {
  it('menyimpan nilai persis dari server dan hanya mengirim ucapan serta link', async () => {
    const t = setup();
    await t.say('.mancing');
    expect(t.last()).toBe(
      `Yatta! Selamat kamu dapat "Sunburst" silahkan cek .inventory untuk melihat hasil tangkapan ya! (≧▽≦)\n${FISH.url}`,
    );
    expect(t.linkPreview).toHaveBeenCalledWith(FISH.url);
    expect(t.db.game.fish(ANI, 1)).toMatchObject({
      name: 'Sunburst', rarity: 'Uncommon', size: 19.44, weight: 3.65, price: 2309, url: FISH.url,
    });
    const [url, init] = t.api.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/api/play/fishing`);
    expect(init).toMatchObject({ method: 'POST', headers: { 'x-bot-key': 'rahasia' }, redirect: 'error' });
    await t.say('.tas');
    expect(t.last()).toContain('#1 Sunburst · Uncommon · 3.65 kg · 🪙23.09');
  });

  it('jeda 30 detik dan tas penuh tidak memanggil server', async () => {
    const t = setup();
    await t.say('.mancing');
    await t.say('.mancing');
    expect(t.last()).toBe('Tunggu 30 detik lagi ya~');
    t.clock.now += RULES.fishCooldownMs;
    for (let i = 1; i < RULES.bagSize; i++) t.db.game.addCatch(ANI, t.fishRow, 0);
    await t.say('.mancing');
    expect(t.last()).toContain('Tasmu penuh');
    expect(t.api).toHaveBeenCalledTimes(1);
  });

  it('dua perintah bersamaan hanya mengundi sekali', async () => {
    const t = setup();
    await Promise.all([t.say('.mancing'), t.say('.mancing')]);
    expect(t.api).toHaveBeenCalledTimes(1);
    expect(t.db.game.bagTotals(ANI).count).toBe(1);
  });

  it.each([
    ['server menolak kunci', async () => json({}, 401), 'Gagal terhubung'],
    ['belum ada data', async () => json({}, 409), 'Kolamnya masih kosong'],
    ['jaringan putus', async () => Promise.reject(new Error('offline')), 'Gagal terhubung'],
    ['link ke domain lain', async () => json({ ...FISH, url: 'https://jahat.example/x' }), 'Gagal terhubung'],
  ])('%s: tidak ada ikan, tidak diulang', async (_name, request, message) => {
    const t = setup(request as typeof fetch);
    await t.say('.mancing');
    expect(t.last()).toContain(message);
    expect(t.db.game.bagTotals(ANI).count).toBe(0);
    expect(t.api).toHaveBeenCalledTimes(1);
  });
});

describe('jual dan kunci', () => {
  it('nomor tetap, ikan terkunci tidak terjual, pesan dobel tidak menjual ikan lain', async () => {
    const t = setup();
    for (const price of [100, 200, 400]) t.db.game.addCatch(ANI, { ...t.fishRow, price }, 0);
    await t.say('.kunci 2');
    await t.say('.jual 2');
    expect(t.last()).toContain('dikunci');
    await t.say('.jual 1');
    await t.say('.jual 1');
    expect(t.last()).toContain('tidak ada di daftarmu');
    expect(t.db.game.player(ANI).balance).toBe(100);
    await t.say('.jual semua');
    expect(t.db.game.player(ANI).balance).toBe(500);
    expect(t.db.game.bag(ANI, 10, 0).map((f) => f.no)).toEqual([2]);
    await t.say('.jual semua');
    expect(t.last()).toContain('Tidak ada ikan');
    expect(t.db.game.addCatch(ANI, t.fishRow, 0)).toBe(4);
  });

  it('koleksi menghitung spesies, termasuk yang sudah dijual', async () => {
    const t = setup();
    t.give(ANI, 100);
    t.db.game.addCatch(ANI, t.fishRow, 0);
    await t.say('.koleksi');
    expect(t.last()).toContain('1 dari 2');
  });

  it('hanya bisa mengubah milik sendiri', async () => {
    const t = setup();
    t.db.game.addCatch(ANI, t.fishRow, 0);
    t.db.game.player(ANI);
    t.db.game.adopt(ANI, 0, { species: 'Momo', category: null, url: PET.url }, 0);
    for (const command of ['.jual 1', '.kunci 1', '.pilihpet 1', '.lepas 1 ya']) {
      await t.say(command, BUDI, 'Budi');
      expect(t.last()).toContain('tidak ada di daftarmu');
    }
    expect(t.db.game.bagTotals(ANI).count).toBe(1);
    expect(t.db.game.pets(ANI)).toHaveLength(1);
  });
});

describe('pet', () => {
  it('gacha pertama gratis, berikutnya 100 koin', async () => {
    const t = setup();
    await t.say('.gacha');
    expect(t.last()).toContain(`pet "Momo"`);
    await t.say('.gacha');
    expect(t.last()).toContain('Tunggu 1 menit');
    t.clock.now += RULES.gachaCooldownMs;
    await t.say('.gacha');
    expect(t.last()).toBe('Koinmu belum cukup, butuh 🪙100.00');
    t.give(ANI, 150_00);
    await t.say('.gacha');
    expect(t.db.game.player(ANI).balance).toBe(50_00);
    expect(t.db.game.pets(ANI).map((p) => p.no)).toEqual([1, 2]);
  });

  it('server gagal: koin utuh dan jatah gratis tidak hangus; koin ditahan selama undian', async () => {
    let fail: (() => void) | undefined;
    const t = setup((() => new Promise<Response>((resolve) => (fail = () => resolve(json({}, 500))))) as typeof fetch);
    t.db.game.player(ANI);
    t.db.game.adopt(ANI, 0, { species: 'Momo', category: null, url: PET.url }, 0);
    t.give(ANI, 105_00);
    const drawing = t.say('.gacha');
    await vi.waitFor(() => expect(fail).toBeDefined());
    expect(t.game.available(ANI)).toBe(5_00);
    await t.say('.makan');
    expect(t.last()).toContain('Koinmu belum cukup');
    expect(t.db.game.player(ANI).balance).toBe(105_00); // belum dipotong di database
    fail!();
    await drawing;
    expect(t.game.available(ANI)).toBe(105_00);
    expect(t.db.game.pets(ANI)).toHaveLength(1);

    const free = setup((async () => json({}, 500)) as typeof fetch);
    await free.say('.gacha');
    expect(free.db.game.player(ANI).freeGachaUsed).toBe(0);
  });

  it('makan, XP, level, nama, dan lepas', async () => {
    const t = setup();
    await t.say('.gacha');
    t.give(ANI, 100_00);
    await t.say('.namapet Si Imut');
    for (let i = 0; i < 5; i++) {
      await t.say('.makan');
      t.clock.now += RULES.feedCooldownMs;
    }
    expect(t.last()).toContain('Naik ke level 2');
    expect(t.db.game.player(ANI).balance).toBe(50_00);
    expect(level(49)).toBe(1);
    await t.say('.makan');
    await t.say('.makan');
    expect(t.last()).toBe('Tunggu 6 jam 0 menit lagi ya~');
    await t.say('.pet');
    expect(t.last()).toContain('Si Imut (Momo)');
    expect(t.last()).toContain(PET.url);
    await t.say('.namapet ' + 'x'.repeat(21));
    expect(t.last()).toContain('1 sampai 20');
    await t.say('.lepas 1');
    expect(t.db.game.pets(ANI)).toHaveLength(1);
    await t.say('.lepas 1 ya');
    expect(t.db.game.pets(ANI)).toHaveLength(0);
    await t.say('.pet');
    expect(t.last()).toContain('Belum ada pet aktif');
  });

  it('top memakai nama tampilan, tanpa nomor telepon', async () => {
    const t = setup();
    t.give(ANI, 500);
    t.give(BUDI, 900);
    await t.say('.saldo');
    await t.say('.top', BUDI, '+62 810-0000-0002');
    expect(t.last()).toBe('🏆 Koin terbanyak\n1. Pemain — 🪙9.00\n2. Ani — 🪙5.00');
    expect(displayName('a\n\nb')).toBe('a b');
  });
});
