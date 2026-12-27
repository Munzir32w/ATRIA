import { normalizeMessageContent } from 'baileys';
import { findMedia } from '../../services/media/source.js';
import { LANGUAGES } from '../../services/rpgm/job.js';
import type { Command, CommandContext } from '../../types/index.js';
import { UserError } from '../../utils/errors.js';

async function translate(ctx: CommandContext, word: string | undefined): Promise<void> {
  const target = LANGUAGES.find((l) => l === (word ?? 'id').toLowerCase());
  if (!target) throw new UserError(`Bahasa yang didukung: ${LANGUAGES.join(', ')}`);
  const source = findMedia(ctx.message);
  const document = normalizeMessageContent(source?.message.message)?.documentMessage;
  if (!source || !document) {
    throw new UserError(`Kirim ZIP game RPG Maker 2000/2003 sebagai dokumen dengan caption ${ctx.config.prefix}rpgm translate, atau balas dokumennya.`);
  }
  if (source.quotedViewOnce) throw new UserError('Media sekali lihat tidak aku proses yaa~');

  const key = await ctx.reply(
    'Aku mulai terjemahkan yaa~ Teks game dikirim ke Google/Microsoft untuk diterjemahkan.\n.rpgm status · .rpgm batal',
  );
  await ctx.features.rpgm.start({
    user: ctx.sender,
    fileName: document.fileName ?? 'game.zip',
    size: source.size,
    target,
    download: (signal) => ctx.download(source.message, signal),
    progress: async (text) => key && ctx.edit(key, text),
    deliver: (path, fileName) => ctx.send({ document: { url: path }, mimetype: 'application/zip', fileName }),
    reply: (text) => ctx.reply(text),
  });
}

export const rpgm: Command = {
  name: 'rpgm',
  category: 'UTILITY',
  description: 'Terjemahkan game RPG Maker 2000/2003',
  usage: 'rpgm translate [id|en|es|fr|de] | status | batal',
  permission: 'all',
  limit: (args) => args[0]?.toLowerCase() === 'translate',
  async run(ctx) {
    if (ctx.config.rpgm.access === 'owner' && !ctx.isOwner) throw new UserError('Command ini khusus pemilik aku yaa~');
    const [action = '', language] = ctx.args;
    switch (action.toLowerCase()) {
      case 'translate':
        return translate(ctx, language);
      case 'status':
        await ctx.reply(ctx.features.rpgm.status());
        return;
      case 'batal':
        ctx.features.rpgm.cancel(ctx.sender, ctx.isOwner);
        await ctx.reply('Oke, aku hentikan~');
        return;
      default:
        throw new UserError(`Pakai: ${ctx.config.prefix}rpgm translate [${LANGUAGES.join('|')}] | status | batal`);
    }
  },
};
