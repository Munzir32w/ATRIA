import type { Pet } from '../../database/game.js';
import { coins, level, RULES } from '../../services/game/rules.js';
import type { Command, CommandContext } from '../../types/index.js';
import { UserError } from '../../utils/errors.js';

const petName = (p: Pet) => (p.nickname ? `${p.nickname} (${p.species})` : p.species);

/** Nama WhatsApp bebas diisi orang: satu baris, pendek, dan bukan nomor telepon. */
export function displayName(raw: string | null | undefined): string {
  const name = [...(raw ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()].slice(0, 32).join('');
  return !name || /^[+\d\s()-]{7,}$/.test(name) ? 'Pemain' : name;
}

function numberArg(ctx: CommandContext, usage: string): number {
  const match = /^#?(\d{1,9})$/.exec(ctx.args[0] ?? '');
  if (!match) throw new UserError(`Pakai: ${ctx.config.prefix}${usage}`);
  return Number(match[1]);
}

function pageOf(ctx: CommandContext, count: number): { page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(count / RULES.pageSize));
  return { page: Math.min(Math.max(1, Math.trunc(Number(ctx.args[0])) || 1), pages), pages };
}

/** Semua command game mencatat nama tampilan untuk `.top`. */
function game(command: Omit<Command, 'category' | 'permission'>): Command {
  return {
    ...command,
    category: 'GAME',
    permission: 'all',
    async run(ctx) {
      if (ctx.message.pushName) ctx.game.store.setName(ctx.sender, displayName(ctx.message.pushName));
      else ctx.game.store.player(ctx.sender);
      await command.run(ctx);
    },
  };
}

/** Kartu hasil (berat, ukuran, harga) sudah ada di gambar pratinjau, jadi tidak ditulis ulang. */
async function announce(ctx: CommandContext, message: string, url: string): Promise<void> {
  await ctx.send({ text: `${message}\n${url}`, linkPreview: await ctx.linkPreview(url) });
}

export const mancing = game({
  name: 'mancing',
  description: 'Memancing ikan',
  async run(ctx) {
    await ctx.gameQueue.run(ctx.sender, async (signal) => {
      await ctx.typing().catch(() => {});
      const fish = await ctx.game.fish(ctx.sender, signal);
      const message = `Yatta! Selamat kamu dapat "${fish.name}" silahkan cek ${ctx.config.prefix}inventory untuk melihat hasil tangkapan ya! (≧▽≦)`;
      await announce(ctx, message, fish.url);
    });
  },
});

export const inventory = game({
  name: 'inventory',
  aliases: ['tas', 'inv'],
  description: 'Isi tas: ikan hasil tangkapan',
  usage: 'inventory [halaman]',
  async run(ctx) {
    const { prefix } = ctx.config;
    const { count, value } = ctx.game.store.bagTotals(ctx.sender);
    if (!count) {
      await ctx.reply(`Tasmu masih kosong. Coba ${prefix}mancing yaa~ 🎣`);
      return;
    }
    const { page, pages } = pageOf(ctx, count);
    const rows = ctx.game.store
      .bag(ctx.sender, RULES.pageSize, (page - 1) * RULES.pageSize)
      .map((f) =>
        [`#${f.no} ${f.name}`, f.rarity, f.weight === null ? null : `${f.weight} kg`, coins(f.price)].filter(Boolean).join(' · ') +
        (f.locked ? ' 🔒' : ''),
      );
    await ctx.reply(
      [
        `🎒 Inventory (${count}/${RULES.bagSize}) — halaman ${page}/${pages}`,
        ...rows,
        '',
        `Nilai semua ikan: ${coins(value)}`,
        `Koin: ${coins(ctx.game.available(ctx.sender))}`,
        `Jual: ${prefix}jual <nomor> atau ${prefix}jual semua`,
      ].join('\n'),
    );
  },
});

export const jual = game({
  name: 'jual',
  description: 'Menjual ikan jadi koin',
  usage: 'jual <nomor|semua>',
  async run(ctx) {
    const no = ctx.args[0]?.toLowerCase() === 'semua' ? null : numberArg(ctx, 'jual <nomor> atau jual semua');
    const sold = ctx.game.sell(ctx.sender, no);
    const what = sold.name ? `${sold.name} (#${no})` : `${sold.count} ikan`;
    await ctx.reply(`Terjual: ${what} seharga ${coins(sold.total)}\nKoin kamu: ${coins(ctx.game.available(ctx.sender))}`);
  },
});

export const kunci = game({
  name: 'kunci',
  description: 'Mengunci ikan agar tidak ikut terjual',
  usage: 'kunci <nomor>',
  async run(ctx) {
    const fish = ctx.game.toggleLock(ctx.sender, numberArg(ctx, 'kunci <nomor>'));
    await ctx.reply(fish.locked ? `🔒 ${fish.name} (#${fish.no}) dikunci` : `🔓 ${fish.name} (#${fish.no}) dibuka`);
  },
});

export const koleksi = game({
  name: 'koleksi',
  description: 'Jumlah spesies ikan yang pernah ditangkap',
  async run(ctx) {
    const { caught, total } = await ctx.game.collection(ctx.sender);
    await ctx.reply(`📖 Koleksi ikan: ${caught} dari ${total} spesies`);
  },
});

export const gacha = game({
  name: 'gacha',
  description: 'Mengundi pet (pertama gratis)',
  async run(ctx) {
    await ctx.gameQueue.run(ctx.sender, async (signal) => {
      await ctx.typing().catch(() => {});
      const { pet, price } = await ctx.game.gacha(ctx.sender, signal);
      const cost = price ? `(-${coins(price)}) ` : '';
      const message = `Yatta! Selamat kamu dapat pet "${pet.species}" ${cost}silahkan cek ${ctx.config.prefix}petku untuk melihat ya! (≧▽≦)`;
      await announce(ctx, message, pet.url);
    });
  },
});

export const petku = game({
  name: 'petku',
  description: 'Daftar pet milikmu',
  usage: 'petku [halaman]',
  async run(ctx) {
    const pets = ctx.game.store.pets(ctx.sender);
    if (!pets.length) {
      await ctx.reply(`Kamu belum punya pet. Coba ${ctx.config.prefix}gacha, yang pertama gratis~`);
      return;
    }
    const { page, pages } = pageOf(ctx, pets.length);
    const { activePet } = ctx.game.store.player(ctx.sender);
    const rows = pets
      .slice((page - 1) * RULES.pageSize, page * RULES.pageSize)
      .map((p) => `#${p.no} ${petName(p)} · Lv ${level(p.xp)}${p.id === activePet ? ' ⭐' : ''}`);
    await ctx.reply([`🐾 Petku (${pets.length}/${RULES.maxPets}) — halaman ${page}/${pages}`, ...rows].join('\n'));
  },
});

export const pilihpet = game({
  name: 'pilihpet',
  description: 'Menjadikan pet sebagai pet aktif',
  usage: 'pilihpet <nomor>',
  async run(ctx) {
    const pet = ctx.game.choose(ctx.sender, numberArg(ctx, 'pilihpet <nomor>'));
    await ctx.reply(`⭐ ${petName(pet)} sekarang pet aktifmu`);
  },
});

export const pet = game({
  name: 'pet',
  description: 'Info pet aktif',
  async run(ctx) {
    const p = ctx.game.activePet(ctx.sender);
    const info = `🐾 ${petName(p)}\nNomor: #${p.no}\nLevel: ${level(p.xp)}\nXP: ${p.xp}`;
    await announce(ctx, info, p.url);
  },
});

export const namapet = game({
  name: 'namapet',
  description: 'Memberi nama panggilan pet aktif',
  usage: 'namapet <nama>',
  async run(ctx) {
    ctx.game.rename(ctx.sender, ctx.rawArgs);
    await ctx.reply(`Oke! Sekarang namanya ${ctx.rawArgs.trim()} ✨`);
  },
});

export const makan = game({
  name: 'makan',
  description: 'Memberi makan pet aktif',
  async run(ctx) {
    const p = ctx.game.feed(ctx.sender);
    const up = level(p.xp) > level(p.xp - RULES.feedXp) ? `\nNaik ke level ${level(p.xp)}! 🎉` : '';
    await ctx.reply(
      `Nyam~ ${petName(p)} kenyang (+${RULES.feedXp} XP, -${coins(RULES.feedPrice)})\nLevel ${level(p.xp)} · XP ${p.xp}${up}`,
    );
  },
});

export const lepas = game({
  name: 'lepas',
  description: 'Melepas pet',
  usage: 'lepas <nomor> [ya]',
  async run(ctx) {
    const no = numberArg(ctx, 'lepas <nomor>');
    if (ctx.args[1]?.toLowerCase() !== 'ya') {
      const p = ctx.game.petAt(ctx.sender, no);
      await ctx.reply(`Yakin melepas ${petName(p)}? Tidak bisa dibatalkan.\nKetik ${ctx.config.prefix}lepas ${no} ya`);
      return;
    }
    await ctx.reply(`Dadah, ${petName(ctx.game.release(ctx.sender, no))}~ 👋`);
  },
});

export const saldo = game({
  name: 'saldo',
  aliases: ['koin'],
  description: 'Koin, jumlah ikan, dan jumlah pet',
  async run(ctx) {
    const { count } = ctx.game.store.bagTotals(ctx.sender);
    await ctx.reply(
      `Koin: ${coins(ctx.game.available(ctx.sender))}\nIkan: ${count}\nPet: ${ctx.game.store.pets(ctx.sender).length}`,
    );
  },
});

export const top = game({
  name: 'top',
  aliases: ['leaderboard'],
  description: '10 pemilik koin terbanyak',
  async run(ctx) {
    const rows = ctx.game.store.top().map((p, i) => `${i + 1}. ${displayName(p.name)} — ${coins(p.balance)}`);
    await ctx.reply(rows.length ? `🏆 Koin terbanyak\n${rows.join('\n')}` : 'Belum ada yang punya koin. Jadi yang pertama yuk~');
  },
});

export const gameCommands = [mancing, inventory, jual, kunci, koleksi, gacha, petku, pilihpet, pet, namapet, makan, lepas, saldo, top];
