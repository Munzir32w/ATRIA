import type { StickerRow } from '../../database/index.js';
import { EXPRESSIONS } from '../../services/ai/voice.js';
import type { Command } from '../../types/index.js';

/** Katalog internal ATRIA; bukan daftar pack yang terpasang di WhatsApp siapa pun. */
const line = (s: StickerRow) => `#${s.id} ${s.expression} · ${s.packId} · ${Math.round(s.bytes / 1024)} KB · ${s.status}`;
const owner = { category: 'STICKER', permission: 'owner' } as const;

export const stickerList: Command = {
  ...owner,
  name: 'stickerlist',
  description: 'Daftar pack stiker reaksi',
  async run(ctx) {
    const stickers = ctx.db.stickers().filter((s) => s.status === 'ok');
    const rows = ctx.db.packs().map((p) => `• ${p.id}\n  ${p.title} — ${stickers.filter((s) => s.packId === p.id).length} stiker (${p.status})`);
    await ctx.reply(rows.length ? `Katalog stiker ATRIA\n\n${rows.join('\n')}` : 'Katalog stikernya masih kosong.');
  },
};

export const stickerInfo: Command = {
  ...owner,
  name: 'stickerinfo',
  description: 'Detail satu pack stiker',
  usage: 'stickerinfo <pack-id>',
  async run(ctx) {
    const pack = ctx.db.pack(ctx.args[0]?.toLowerCase() ?? '');
    if (!pack) {
      await ctx.reply(`Pack tidak ditemukan. Lihat ID-nya di ${ctx.config.prefix}stickerlist`);
      return;
    }
    const stickers = ctx.db.stickers().filter((s) => s.packId === pack.id);
    await ctx.reply(
      [
        pack.title,
        `ID: ${pack.id}`,
        `Author: ${pack.author}`,
        `Jenis: ${pack.kind}`,
        `Status: ${pack.status}`,
        `Dibuat: ${new Date(pack.createdAt).toISOString().slice(0, 10)}`,
        '',
        ...stickers.map(line),
      ].join('\n'),
    );
  },
};

export const stickerCount: Command = {
  ...owner,
  name: 'stickercount',
  description: 'Jumlah stiker per ekspresi',
  async run(ctx) {
    const stickers = ctx.db.stickers();
    const ok = stickers.filter((s) => s.status === 'ok');
    const rows = EXPRESSIONS.map((e) => `${e}: ${ok.filter((s) => s.expression === e).length}`);
    await ctx.reply([`Total: ${stickers.length} (siap pakai ${ok.length})`, ...rows].join('\n'));
  },
};

export const stickerSearch: Command = {
  ...owner,
  name: 'stickersearch',
  description: 'Cari stiker berdasarkan ekspresi',
  usage: 'stickersearch <ekspresi>',
  async run(ctx) {
    const wanted = ctx.args[0]?.toLowerCase();
    const found = ctx.db.stickers().filter((s) => s.expression === wanted);
    await ctx.reply(found.length ? found.map(line).join('\n') : `Tidak ada. Ekspresi: ${EXPRESSIONS.join(', ')}`);
  },
};
