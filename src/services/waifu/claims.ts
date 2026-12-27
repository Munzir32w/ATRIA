import type { WAMessageKey } from 'baileys';
import type { Logger } from 'pino';
import type { SocialStore } from '../../database/social.js';
import { mentionText } from '../group/actions.js';
import type { Card } from './anilist.js';

export const CLAIM_MS = 5 * 60_000;
const HEARTS = new Set(['♥️', '♥', '❤️', '❤']);

interface Pending {
  chat: string;
  card: Card;
  expires: number;
}

/** Hasil gacha yang masih bisa diklaim, per ID pesan bot. Hanya di memori. */
export class Claims {
  private readonly pending = new Map<string, Pending>();

  add(messageId: string, chat: string, card: Card, now = Date.now()): void {
    this.pending.set(messageId, { chat, card, expires: now + CLAIM_MS });
    if (this.pending.size > 500) this.pending.delete(this.pending.keys().next().value!);
  }
  /** Sekali ambil, supaya dua reaksi bersamaan tidak sama-sama menang. */
  take(messageId: string, now = Date.now()): Pending | undefined {
    const entry = this.pending.get(messageId);
    this.pending.delete(messageId);
    return entry && entry.expires > now ? entry : undefined;
  }
  restore(messageId: string, entry: Pending): void {
    this.pending.set(messageId, entry);
  }
}

interface Deps {
  claims: Claims;
  store: SocialStore;
  userId: (key: WAMessageKey) => Promise<string>;
  selfId: () => string | undefined;
  muted: (chat: string) => boolean;
  send: (chat: string, content: { text: string; mentions: string[] }) => Promise<unknown>;
  logger: Logger;
}

export interface Reaction {
  /** Pesan yang diberi reaksi. */
  key: WAMessageKey;
  /** `key` di sini milik orang yang bereaksi. */
  reaction: { text?: string | null; key?: WAMessageKey | null };
}

export async function claimByReaction({ claims, store, userId, selfId, muted, send, logger }: Deps, { key, reaction }: Reaction): Promise<void> {
  const reactor = reaction.key;
  if (!key.id || !reactor || !HEARTS.has(reaction.text ?? '')) return;
  const entry = claims.take(key.id);
  if (!entry || muted(entry.chat)) return;
  try {
    const user = await userId(reactor);
    const tag = (reactor.fromMe ? selfId() : reactor.participant || reactor.remoteJid) || user;
    if (!store.addWaifu(user, entry.card, Date.now())) {
      claims.restore(key.id, entry); // sudah punya: biarkan orang lain mengklaim
      return;
    }
    const list = entry.card.kind === 'waifu' ? 'waifulist' : 'husbulist';
    await send(entry.chat, { text: `💍 ${mentionText(tag)} mengklaim *${entry.card.name}*! Cek .${list}`, mentions: [tag] });
  } catch (error) {
    logger.warn({ err: error }, 'klaim waifu gagal');
  }
}
