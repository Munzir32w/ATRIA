import { chmodSync, mkdirSync, renameSync } from 'node:fs';
import { useMultiFileAuthState } from 'baileys';

export async function openSession(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const { state, saveCreds } = await useMultiFileAuthState(dir);
  // `account` terisi setelah pairing benar-benar sukses, baik lewat QR maupun kode.
  return { state, saveCreds, isPaired: () => !!state.creds.account };
}

export type Session = Awaited<ReturnType<typeof openSession>>;

/** Sesi yang sudah logout dipindahkan, bukan dihapus. */
export function quarantineSession(dir: string): string {
  const target = `${dir}.logout-${Date.now()}`;
  renameSync(dir, target);
  return target;
}
