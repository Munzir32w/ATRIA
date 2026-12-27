import { jidNormalizedUser, type GroupMetadata } from 'baileys';
import type { Logger } from 'pino';
import type { Self } from '../../core/identity.js';
import type { GroupStore } from '../../database/group.js';
import { mentionText } from './actions.js';

export const DEFAULT_WELCOME = 'Selamat datang {user} di {grup}! 🎉';
export const DEFAULT_GOODBYE = 'Dadah {user}, sampai jumpa lagi 👋';

export function renderTemplate(template: string, users: string[], group: { subject: string; size: number }): string {
  return template
    .replaceAll('{user}', users.map(mentionText).join(' '))
    .replaceAll('{grup}', group.subject)
    .replaceAll('{jumlah}', String(group.size));
}

export interface MemberEvent {
  id: string;
  participants: (string | { id: string })[];
  action: string;
}

interface Deps {
  store: GroupStore;
  metadata: (jid: string) => Promise<GroupMetadata>;
  send: (jid: string, content: { text: string; mentions: string[] }) => Promise<unknown>;
  self: () => Self;
  logger: Logger;
}

/** Welcome dan goodbye; hanya kalau admin menyalakannya di grup itu. */
export async function greetMembers({ store, metadata, send, self, logger }: Deps, event: MemberEvent): Promise<void> {
  const joined = event.action === 'add';
  if (!joined && event.action !== 'remove') return;
  const settings = store.settings(event.id);
  if (settings.botOff || !(joined ? settings.welcome : settings.goodbye)) return;

  const own = new Set([self().id, self().lid].filter((id): id is string => !!id).map(jidNormalizedUser));
  const users = event.participants.map((p) => (typeof p === 'string' ? p : p.id)).filter((id) => !own.has(jidNormalizedUser(id)));
  if (!users.length) return;
  try {
    const group = await metadata(event.id);
    const template = joined ? (settings.welcomeText ?? DEFAULT_WELCOME) : (settings.goodbyeText ?? DEFAULT_GOODBYE);
    const text = renderTemplate(template, users, { subject: group.subject, size: group.participants.length });
    await send(event.id, { text, mentions: users });
  } catch (error) {
    logger.warn({ err: error }, 'welcome/goodbye gagal dikirim');
  }
}
