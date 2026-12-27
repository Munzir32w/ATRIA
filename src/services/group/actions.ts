/** Aksi grup di WhatsApp, dipisah dari socket supaya bisa dites. */
export interface GroupApi {
  participants(jid: string, ids: string[], action: 'add' | 'remove' | 'promote' | 'demote'): Promise<{ status: string }[]>;
  subject(jid: string, value: string): Promise<void>;
  description(jid: string, value: string): Promise<void>;
  setting(jid: string, value: 'announcement' | 'not_announcement'): Promise<void>;
  inviteCode(jid: string): Promise<string | undefined>;
  revoke(jid: string): Promise<string | undefined>;
}

export const inviteLink = (code: string) => `https://chat.whatsapp.com/${code}`;
export const mentionText = (jid: string) => `@${jid.split('@')[0]!.split(':')[0]}`;
