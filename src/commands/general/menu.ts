import { coins } from '../../services/game/rules.js';
import { quota } from '../../services/limit/tiers.js';
import { userLevel, XP_PER_LEVEL } from '../../services/social/index.js';
import { dayOf } from '../../services/utility/time.js';
import { formatUptime } from '../../utils/format.js';
import { displayName } from '../game/index.js';
import { CATEGORIES, type Command, type CommandContext } from '../../types/index.js';

const REPOSITORY = 'https://github.com/Munzir32w/ATRIA.git';

// Command pemilik hanya tampil untuk pemilik.
const enabled = ({ registry, db, isOwner }: CommandContext) =>
  registry.all().filter((c) => db.isEnabled(c.name) && (c.permission !== 'owner' || isOwner));

/** Nama yang bisa diketik setelah `.menu` untuk tiap kategori. */
const MENU_NAMES: Record<Command['category'], string[]> = {
  GENERAL: ['general', 'umum'],
  AI: ['ai'],
  DOWNLOADER: ['download', 'downloader'],
  STICKER: ['sticker', 'stiker'],
  GROUP: ['group', 'grup'],
  UTILITY: ['tools', 'tool', 'alat', 'utility', 'utilities'],
  GAME: ['game', 'games'],
  SOCIAL: ['social', 'sosial'],
};

/**
 * Bingkai sependek ini supaya muat juga di bubble berpratinjau link, yang lebih sempit; kalau
 * lebih panjang, garis atasnya terlipat jadi dua baris. Lebar atas dan bawah disamakan.
 */
const frameTop = (name: string) => `╭─── 🌸 ${name} CHAN ───╮`;
const FRAME_BOTTOM = '╰───────────────╯';

function profile(ctx: CommandContext): string[] {
  const { sender, db, config, isOwner } = ctx;
  const { label, daily, left } = quota(db.social, sender, isOwner, dayOf(Date.now(), config.timezone));
  const { xp, balance } = db.social.profile(sender);
  return [
    `│  👤 ${displayName(ctx.message.pushName)}`,
    `│  ⭐ Level  : ${userLevel(xp)} (${xp % XP_PER_LEVEL}/${XP_PER_LEVEL} XP)`,
    `│  🪙 Uang   : ${coins(balance)}`,
    `│  🏷️ Status : ${label}`,
    `│  🎟️ Limit  : ${daily === Infinity ? 'unlimited' : `${left}/${daily} hari ini`}`,
    '│',
  ];
}

export const menu: Command = {
  name: 'menu',
  aliases: ['m'],
  category: 'GENERAL',
  description: 'Menampilkan menu',
  usage: 'menu [kategori|all]',
  permission: 'all',
  async run(ctx) {
    const { config, info } = ctx;
    const list = enabled(ctx);
    const wanted = ctx.args[0]?.toLowerCase() ?? '';
    const categories = Object.keys(CATEGORIES) as Command['category'][];
    const only = categories.find((c) => MENU_NAMES[c].includes(wanted));
    const all = wanted === 'all' || wanted === 'semua';

    // Tanpa garis kanan: font WhatsApp tidak monospace, jadi pasti miring.
    const lines = [frameTop(config.botName), '│'];
    if (all || only) {
      for (const category of only ? [only] : categories) {
        const commands = list.filter((c) => c.category === category);
        if (commands.length) lines.push(`│  ୨୧ ${CATEGORIES[category]}`, ...commands.map((c) => `│  ${config.prefix}${c.name}`), '│');
      }
      lines.push(FRAME_BOTTOM, `Ketik ${config.prefix}help <command> untuk panduannya yaa~ ✨`);
      await ctx.reply(lines.join('\n'));
      return;
    }

    lines.push(...profile(ctx));
    for (const category of categories) {
      const count = list.filter((c) => c.category === category).length;
      if (count) lines.push(`│  ୨୧ ${config.prefix}menu ${MENU_NAMES[category][0]} (${count} perintah)`);
    }
    lines.push(
      `│  ୨୧ ${config.prefix}menu all (${list.length} perintah)`,
      '│',
      FRAME_BOTTOM,
      `Versi  : ${info.version}`,
      `Status : ${info.status === 'online' ? 'Online' : 'Menyambung'}`,
      `Uptime : ${formatUptime(process.uptime())}`,
      '',
      `Powered by ${config.botName} ✨`,
      `Repository: ${REPOSITORY}`,
    );
    await ctx.send({ text: lines.join('\n'), linkPreview: await ctx.linkPreview(REPOSITORY) });
  },
};

export const help: Command = {
  name: 'help',
  aliases: ['h'],
  category: 'GENERAL',
  description: 'Menampilkan panduan penggunaan',
  usage: 'help [command]',
  permission: 'all',
  async run(ctx) {
    const { prefix } = ctx.config;
    const list = enabled(ctx);
    const wanted = ctx.args[0]?.toLowerCase().replace(prefix, '');
    if (wanted) {
      const command = ctx.registry.find(wanted);
      if (!command || !list.includes(command)) {
        await ctx.reply(`Hmm, aku belum punya command "${wanted}" nih~ Coba ${prefix}help yaa!`);
        return;
      }
      const aliases = command.aliases?.map((a) => prefix + a).join(', ') || '-';
      const needs = [
        command.permission === 'owner' && 'pemilik bot',
        command.permission === 'admin' && 'admin grup',
        command.groupOnly && command.permission !== 'admin' && 'hanya di grup',
        command.botAdmin && 'bot harus admin',
      ].filter(Boolean);
      await ctx.reply(
        `🌸 ${prefix}${command.name}\n${command.description}\nSingkatan: ${aliases}\nPakai: ${prefix}${command.usage ?? command.name}${needs.length ? `\nIzin: ${needs.join(', ')}` : ''}`,
      );
      return;
    }
    const rows = list.map((c) => {
      const aliases = c.aliases?.length ? ` (${c.aliases.map((a) => prefix + a).join(', ')})` : '';
      return `• ${prefix}${c.name}${aliases} — ${c.description}`;
    });
    await ctx.reply(`Hewooo! Ini panduannya yaa~ 🐱\n\n${rows.join('\n')}`);
  },
};
