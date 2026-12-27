import type { Waifu } from '../../database/social.js';
import { CLAIM_MS } from '../../services/waifu/claims.js';
import type { Command } from '../../types/index.js';

const PAGE = 10;

function roll(kind: Waifu['kind'], name: string, alias: string): Command {
  return {
    name,
    aliases: [alias],
    category: 'GAME',
    description: `Gacha ${kind} (klaim dengan reaksi ♥️)`,
    permission: 'all',
    limit: true,
    async run(ctx) {
      await ctx.gameQueue.run(ctx.sender, async (signal) => {
        await ctx.typing().catch(() => {});
        const card = await ctx.features.anilist.random(kind, signal);
        const text = `✨ *${card.name}*\n${card.series}\n\nReaksi ♥️ untuk klaim (${CLAIM_MS / 60_000} menit)\n${card.url}`;
        const preview = await ctx.linkPreview(card.url, { title: card.name, description: card.series, image: card.image });
        const sent = await ctx.send({ text, linkPreview: preview });
        if (sent?.id) ctx.features.claims.add(sent.id, ctx.chat, card);
      });
    },
  };
}

function list(kind: Waifu['kind']): Command {
  return {
    name: `${kind}list`,
    category: 'GAME',
    description: `Daftar ${kind} milikmu`,
    usage: `${kind}list [halaman]`,
    permission: 'all',
    async run(ctx) {
      const owned = ctx.db.social.waifus(ctx.sender, kind);
      if (!owned.length) {
        await ctx.reply(`Belum punya ${kind}. Coba ${ctx.config.prefix}${kind === 'waifu' ? 'w' : 'husbu'} yaa~`);
        return;
      }
      const pages = Math.ceil(owned.length / PAGE);
      const page = Math.min(Math.max(1, Math.trunc(Number(ctx.args[0])) || 1), pages);
      const rows = owned
        .slice((page - 1) * PAGE, page * PAGE)
        .map((w, i) => `${(page - 1) * PAGE + i + 1}. ${w.name} — ${w.series}\n   ${w.url}`);
      // Tanpa pratinjau: daftarnya berisi banyak link.
      await ctx.send({ text: [`💖 ${kind === 'waifu' ? 'Waifu' : 'Husbu'}mu (${owned.length}) — ${page}/${pages}`, ...rows].join('\n'), linkPreview: null });
    },
  };
}

export const waifuCommands = [roll('waifu', 'w', 'waifu'), roll('husbu', 'husbu', 'hb'), list('waifu'), list('husbu')];
