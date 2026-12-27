import type { Logger } from 'pino';
import type { SocialStore } from '../../database/social.js';
import { mentionText } from '../group/actions.js';

const GIVE_UP_MS = 86_400_000;

/** Kirim pengingat yang jatuh tempo. Dihapus hanya setelah terkirim, jadi tahan restart. */
export async function deliverReminders(
  store: SocialStore,
  send: (chat: string, content: { text: string; mentions: string[] }) => Promise<unknown>,
  logger: Logger,
  now = Date.now(),
  muted: (chat: string) => boolean = () => false,
): Promise<void> {
  for (const reminder of store.dueReminders(now)) {
    // Bot sedang dimatikan di grup itu: tunggu; lewat sehari dibuang.
    if (muted(reminder.chat)) {
      if (now - reminder.at > GIVE_UP_MS) store.deleteReminder(reminder.id, reminder.player);
      continue;
    }
    try {
      await send(reminder.chat, { text: `⏰ ${mentionText(reminder.player)} pengingat: ${reminder.text}`, mentions: [reminder.player] });
      store.deleteReminder(reminder.id, reminder.player);
    } catch (error) {
      logger.warn({ err: error }, 'pengingat gagal dikirim');
      // Misalnya sudah dikeluarkan dari grup: jangan dicoba selamanya.
      if (now - reminder.at > GIVE_UP_MS) store.deleteReminder(reminder.id, reminder.player);
    }
  }
}
