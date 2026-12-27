import { normalizeMessageContent } from 'baileys';
import type { CommandContext } from '../types/index.js';
import { UserError } from '../utils/errors.js';
import { extractText } from './parser.js';

export const contextInfo = (ctx: CommandContext) => normalizeMessageContent(ctx.message.message)?.extendedTextMessage?.contextInfo;
export const quotedText = (ctx: CommandContext) => extractText(contextInfo(ctx)?.quotedMessage) || '';

/** Orang yang dituju: yang di-mention, lalu pengirim pesan yang dibalas, lalu nomor di argumen. */
export function targets(ctx: CommandContext): string[] {
  const info = contextInfo(ctx);
  if (info?.mentionedJid?.length) return info.mentionedJid;
  if (info?.quotedMessage && info.participant) return [info.participant];
  return ctx.rawArgs
    .split(',')
    .map((part) => part.replace(/[\s()+-]/g, ''))
    .filter((digits) => /^\d{8,15}$/.test(digits))
    .map((digits) => `${digits.replace(/^0/, '62')}@s.whatsapp.net`);
}

export function oneTarget(ctx: CommandContext, usage: string): string {
  const [target] = targets(ctx);
  if (!target) throw new UserError(`Tag atau balas pesan orangnya yaa~ (${ctx.config.prefix}${usage})`);
  return target;
}
