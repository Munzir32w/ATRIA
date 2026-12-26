import { isPnUser, jidNormalizedUser, type WAMessageKey } from 'baileys';

/** JID akun bot sendiri (nomor telepon dan LID), terisi setelah tersambung. */
export interface Self {
  id?: string | undefined;
  lid?: string | undefined;
}

/**
 * Satu identitas per orang. Di grup WhatsApp pengirim bisa berupa LID, di chat lain nomor
 * telepon; nomor telepon diutamakan supaya XP dan profil tidak terpecah.
 */
export async function resolveUserId(
  key: WAMessageKey,
  self: Self,
  pnForLid: (lid: string) => Promise<string | null | undefined>,
): Promise<string> {
  // Di chat pribadi, `remoteJid` pesan sendiri adalah lawan bicara, bukan kita.
  if (key.fromMe && self.id) return jidNormalizedUser(self.id);
  const ids = key.participant ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt];
  const phone = ids.find((id) => !!id && isPnUser(id));
  if (phone) return jidNormalizedUser(phone);
  const lid = ids[0]!;
  const mapped = await pnForLid(lid).catch(() => null);
  return jidNormalizedUser(mapped || lid);
}
