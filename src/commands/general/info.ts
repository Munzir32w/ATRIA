import { platformLabel } from '../../platform/index.js';
import { formatUptime, memoryMB } from '../../utils/format.js';
import type { Command } from '../../types/index.js';

export const ping: Command = {
  name: 'ping',
  aliases: ['p'],
  category: 'GENERAL',
  description: 'Mengecek respons bot',
  permission: 'all',
  async run(ctx) {
    const start = performance.now();
    const key = await ctx.reply('Pong! 🏓 Sebentar, aku ukur dulu~');
    if (key) await ctx.edit(key, `Pong! 🏓 ${Math.round(performance.now() - start)} ms, nyaa~ ✨`);
  },
};

export const runtime: Command = {
  name: 'runtime',
  aliases: ['rt'],
  category: 'GENERAL',
  description: 'Menampilkan uptime bot',
  permission: 'all',
  async run(ctx) {
    await ctx.reply(`Aku sudah bangun selama ${formatUptime(process.uptime())}~ Ehehe~ ✨`);
  },
};

export const status: Command = {
  name: 'status',
  aliases: ['st'],
  category: 'GENERAL',
  description: 'Mengecek status koneksi',
  permission: 'all',
  async run(ctx) {
    const { info, db } = ctx;
    const totals = db.totals();
    const mark = (ok: boolean) => (ok ? '✅ Ada' : '❌ Belum ada');
    await ctx.reply(
      [
        '🌸 Status ATRIA',
        `Koneksi : ${info.status === 'online' ? 'Online' : 'Menyambung'}`,
        `Uptime : ${formatUptime(process.uptime())}`,
        `Memori : ${memoryMB()} MB`,
        `Pesan diproses : ${info.messagesProcessed}`,
        `Media diproses sekarang : ${ctx.queue.running}`,
        `Pengguna / command : ${totals.users} / ${totals.commands}`,
        `Platform : ${platformLabel()}`,
        `FFmpeg : ${mark(info.dependencies.ffmpeg)}`,
        `yt-dlp : ${mark(info.dependencies.ytdlp)}`,
      ].join('\n'),
    );
  },
};

export const owner: Command = {
  name: 'owner',
  aliases: ['own'],
  category: 'GENERAL',
  description: 'Menampilkan informasi pemilik bot',
  permission: 'all',
  async run(ctx) {
    const number = ctx.config.ownerNumber;
    await ctx.reply(
      number ? `Ini pemilik aku~ 💗\nhttps://wa.me/${number}` : 'Yahh, nomor pemilik belum diatur di OWNER_NUMBER nih~',
    );
  },
};
