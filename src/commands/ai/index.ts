import { UserError } from '../../utils/errors.js';
import { normalizeMessageContent } from 'baileys';
import { AI_MODES, type AiMode } from '../../services/ai/manager.js';
import type { Command, CommandContext } from '../../types/index.js';
import { extractText } from '../parser.js';

/** Dipakai oleh `.ai` dan oleh balasan ke pesan ATRIA. */
export async function answer(ctx: CommandContext, question: string): Promise<void> {
  if (!ctx.ai.manager.configured) {
    await ctx.reply('AI-nya belum diatur pemilik aku nih (｡•́︿•̀｡)');
    return;
  }
  const quoted = normalizeMessageContent(ctx.message.message)?.extendedTextMessage?.contextInfo?.quotedMessage;
  await ctx.typing().catch(() => {});
  const messages = await ctx.ai.ask({
    name: ctx.message.pushName,
    group: ctx.chat.endsWith('@g.us'),
    key: ctx.conversationKey,
    sender: ctx.sender,
    text: question,
    quoted: extractText(quoted) || undefined,
  });
  for (const message of messages) await ctx.reply(message);
}

/** Subcommand hanya dikenali kalau persis; selain itu dianggap pertanyaan. */
function subcommand(args: string[]): string | null {
  const [first, second, third, ...rest] = args.map((a) => a.toLowerCase());
  if (!first) return null;
  if (['status', 'provider', 'test', 'usage', 'reset', 'clear'].includes(first) && !second) return first;
  if (first === 'mode' && AI_MODES.includes(second as AiMode) && !rest.length && (second === 'manual' || !third)) return 'mode';
  return null;
}

async function admin(ctx: CommandContext, action: string): Promise<void> {
  const { manager } = ctx.ai;
  if (action === 'status' || action === 'provider') await ctx.reply(manager.status());
  else if (action === 'usage') await ctx.reply(manager.usage());
  else if (action === 'test') {
    await ctx.reply('Sebentar, aku tes dulu ya~');
    await ctx.reply(await manager.test());
  } else {
    const mode = ctx.args[1]!.toLowerCase() as AiMode;
    const ok = manager.setMode(mode, ctx.args[2]?.toLowerCase());
    await ctx.reply(
      ok
        ? `Yatta! Mode AI sekarang: ${mode}`
        : `Pakai: ${ctx.config.prefix}ai mode manual <${manager.providers.map((p) => p.name).join('|') || 'penyedia'}>`,
    );
  }
}

export const ai: Command = {
  name: 'ai',
  // reset dan subcommand pemilik tidak memakai limit.
  limit: (args) => !subcommand(args),
  category: 'AI',
  description: 'Tanya apa saja ke ATRIA (balas jawabannya untuk lanjut)',
  usage: 'ai <pertanyaan>',
  permission: 'all',
  async run(ctx) {
    const action = subcommand(ctx.args);
    if (action === 'reset' || action === 'clear') {
      ctx.ai.reset(ctx.conversationKey);
      await ctx.reply('Oke, obrolan kita sudah aku lupakan (｡•̀ᴗ-)✧');
    } else if (action) {
      if (!ctx.isOwner) await ctx.reply('Ehehe~ itu khusus pemilik aku ya!');
      else await admin(ctx, action);
    } else if (!ctx.rawArgs) {
      throw new UserError(`Mau tanya apa? Tulis begini ya: ${ctx.config.prefix}ai <pertanyaan> (≧▽≦)`);
    } else {
      await answer(ctx, ctx.rawArgs);
    }
  },
};
