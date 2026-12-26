import { formatUptime } from '../../utils/format.js';
import { CATEGORIES, type Command, type CommandContext } from '../../types/index.js';

const REPOSITORY = 'https://github.com/Munzir32w/ATRIA.git';

// Command pemilik hanya tampil untuk pemilik.
const enabled = ({ registry, db, isOwner }: CommandContext) =>
  registry.all().filter((c) => db.isEnabled(c.name) && (c.permission !== 'owner' || isOwner));

export const menu: Command = {
  name: 'menu',
  aliases: ['m'],
  category: 'GENERAL',
  description: 'Menampilkan menu utama',
  usage: 'menu [kategori]',
  permission: 'all',
  async run(ctx) {
    const { config, info } = ctx;
    const list = enabled(ctx);
    // `.menu sticker` atau `.menu group`: satu kategori saja. Selain itu menu penuh.
    const wanted = ctx.args[0]?.toUpperCase();
    const only = Object.entries(CATEGORIES).find(
      ([key, label]) => !!wanted && (label.startsWith(wanted) || key === wanted) && list.some((c) => c.category === key),
    )?.[0];
    // Tanpa garis kanan: font WhatsApp tidak monospace, jadi pasti miring.
    const lines = [`╭───── 🌸 ${config.botName} BOT ─────╮`, '│'];
    for (const [category, label] of Object.entries(CATEGORIES)) {
      const commands = list.filter((c) => c.category === category && (!only || only === category));
      if (commands.length) lines.push(`│  ୨୧ ${label}`, ...commands.map((c) => `│  ${config.prefix}${c.name}`), '│');
    }
    lines.push(
      '╰────────────────╯',
      `Versi  : ${info.version}`,
      `Status : ${info.status === 'online' ? 'Online' : 'Menyambung'}`,
      `Uptime : ${formatUptime(process.uptime())}`,
      '',
      `Ketik ${config.prefix}help untuk panduannya yaa~ ✨`,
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
