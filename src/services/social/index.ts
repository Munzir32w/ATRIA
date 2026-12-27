import { isJidGroup, normalizeMessageContent, type WAMessage } from 'baileys';
import type { Logger } from 'pino';
import type { Self } from '../../core/identity.js';
import type { Middleware } from '../../core/events.js';
import type { SocialStore } from '../../database/social.js';
import { mentionText } from '../group/actions.js';
import { duration } from '../game/rules.js';
import { dayOf, yesterdayOf } from '../utility/time.js';

export const XP_PER_LEVEL = 100;
export const userLevel = (xp: number) => Math.floor(xp / XP_PER_LEVEL) + 1;
const NOTICE_MS = 5 * 60_000;

export const recordActivity = (store: SocialStore, id: string, timeZone: string, time = Date.now()) =>
  store.activity(id, dayOf(time, timeZone), yesterdayOf(time, timeZone), time);

type Send = (chat: string, content: { text: string; mentions?: string[] }, quoted?: WAMessage) => Promise<unknown>;

interface AfkDeps {
  store: SocialStore;
  send: Send;
  self: () => Self;
  userId: (jid: string) => Promise<string>;
  prefix: () => string;
  logger: Logger;
  now?: () => number;
}

/** AFK mati sendiri saat orangnya kirim pesan; orang yang mencarinya diberi tahu. */
export function afkWatch({ store, send, self, userId: resolve, prefix, logger, now = Date.now }: AfkDeps): Middleware {
  const noticed = new Map<string, number>();

  return async ({ message, chat, userId, text }) => {
    const mine = store.afk(userId);
    if (mine && !text.toLowerCase().startsWith(`${prefix()}afk`)) {
      store.setAfk(userId, null, null);
      await send(chat, { text: `👋 Selamat datang kembali! Kamu AFK selama ${duration(now() - mine.since)}` }, message).catch(
        (error: unknown) => logger.warn({ err: error }, 'pesan AFK gagal'),
      );
      return false;
    }

    const info = normalizeMessageContent(message.message)?.extendedTextMessage?.contextInfo;
    const wanted = [...(info?.mentionedJid ?? []), ...(info?.participant ? [info.participant] : [])];
    // Chat pribadi ke akun ini: yang dicari adalah pemiliknya.
    const own = self().id;
    if (!isJidGroup(chat) && !message.key.fromMe && own) wanted.push(own);

    for (const jid of [...new Set(wanted)].slice(0, 10)) {
      const id = await resolve(jid);
      const away = id === userId ? undefined : store.afk(id);
      if (!away) continue;
      const key = `${chat}|${id}`;
      if (now() - (noticed.get(key) ?? 0) < NOTICE_MS) continue;
      noticed.set(key, now());
      if (noticed.size > 500) noticed.delete(noticed.keys().next().value!);
      const reason = away.reason ? `: ${away.reason}` : '';
      await send(chat, { text: `💤 ${mentionText(jid)} sedang AFK sejak ${duration(now() - away.since)} lalu${reason}`, mentions: [jid] }, message).catch(
        (error: unknown) => logger.warn({ err: error }, 'pesan AFK gagal'),
      );
    }
    return false;
  };
}
