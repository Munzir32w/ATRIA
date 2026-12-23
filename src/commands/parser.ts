import { normalizeMessageContent, type WAMessageContent } from 'baileys';

export interface ParsedCommand {
  name: string;
  args: string[];
  rawArgs: string;
}

/** Teks biasa, balasan, atau caption media (termasuk pesan sementara / sekali lihat). */
export function extractText(content: WAMessageContent | null | undefined): string {
  const m = normalizeMessageContent(content);
  return (
    m?.conversation ||
    m?.extendedTextMessage?.text ||
    m?.imageMessage?.caption ||
    m?.videoMessage?.caption ||
    m?.documentMessage?.caption ||
    ''
  );
}

export function parseCommand(text: string, prefix: string): ParsedCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith(prefix)) return null;
  const match = /^([a-z][a-z0-9]*)(?:\s+([\s\S]*))?$/i.exec(trimmed.slice(prefix.length));
  if (!match) return null;
  const rawArgs = (match[2] ?? '').trim();
  return { name: match[1]!.toLowerCase(), args: rawArgs ? rawArgs.split(/\s+/) : [], rawArgs };
}
