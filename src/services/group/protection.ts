import { isJidGroup, type WAMessageKey } from 'baileys';
import type { Logger } from 'pino';
import type { Self } from '../../core/identity.js';
import type { Middleware } from '../../core/events.js';
import type { GroupStore } from '../../database/group.js';
import { mentionText, type GroupApi } from './actions.js';
import { isGroupAdmin, type GroupDirectory } from './directory.js';

const LINK = /(?:https?:\/\/|www\.)[^\s]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|id|io|me|gg|ly|xyz|co|info|link|site|shop|app|dev|tv|biz|online)\b(?:\/[^\s]*)?/gi;

/** Nama host dari semua link di dalam teks. */
export function linkHosts(text: string): string[] {
  // Nama host selalu di awal link. Tanpa batas ini deretan "a.a.a." panjang membekukan bot beberapa detik.
  const words = text.split(/\s+/).map((word) => word.slice(0, 300)).join(' ');
  return [...words.matchAll(LINK)].flatMap(([raw]) => {
    const url = URL.parse(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
    return url?.hostname ? [url.hostname.replace(/^www\./, '')] : [];
  });
}

export const isAllowed = (host: string, domains: string[]) => domains.some((d) => host === d || host.endsWith(`.${d}`));

interface Deps {
  store: GroupStore;
  groups: GroupDirectory;
  api: GroupApi;
  send: (jid: string, content: { delete: WAMessageKey } | { text: string; mentions: string[] }) => Promise<unknown>;
  self: () => Self;
  logger: Logger;
  now?: () => number;
}

/** Antilink dan antispam. Admin grup dan pemilik bot tidak pernah ditindak. */
export function groupProtection({ store, groups, api, send, self, logger, now = Date.now }: Deps): Middleware {
  const recent = new Map<string, number[]>();

  return async ({ message, chat, text, isOwner }) => {
    if (!isJidGroup(chat) || isOwner || message.key.fromMe) return false;
    const settings = store.settings(chat);
    const hosts = settings.antilink === 'off' ? [] : linkHosts(text);
    const domains = hosts.length ? store.domains(chat) : [];
    const linked = hosts.some((host) => !isAllowed(host, domains));

    let spamCount = 0;
    if (settings.antispam) {
      const key = `${chat}|${message.key.participant}`;
      const times = [...(recent.get(key) ?? []).filter((t) => now() - t < settings.spamSeconds * 1000), now()];
      recent.set(key, times);
      if (recent.size > 2000) recent.delete(recent.keys().next().value!);
      spamCount = times.length;
    }
    const spamming = settings.antispam === 1 && spamCount > settings.spamMax;
    if (!linked && !spamming) return false;

    try {
      const group = await groups.get(chat);
      const { participant, participantAlt } = message.key;
      if (isGroupAdmin(group, [participant, participantAlt])) return false;
      if (!isGroupAdmin(group, [self().id, self().lid])) return false; // tanpa hak admin tidak bisa menindak
      await send(chat, { delete: message.key });
      const user = participant!;
      const kick = linked && settings.antilink === 'kick';
      // Peringatan spam hanya sekali per jendela, supaya bot tidak ikut spam.
      if (linked || spamCount === settings.spamMax + 1) {
        const warning = linked ? `link tidak diizinkan di sini${kick ? ', kamu dikeluarkan' : ''}` : 'jangan spam yaa';
        await send(chat, { text: `${mentionText(user)} ${warning}~`, mentions: [user] });
      }
      if (kick) await api.participants(chat, [user], 'remove');
    } catch (error) {
      logger.warn({ err: error }, 'proteksi grup gagal');
    }
    return true; // pesan yang dihapus tidak diproses sebagai command
  };
}
