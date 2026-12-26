import { jidNormalizedUser, type GroupMetadata } from 'baileys';

const TTL_MS = 5 * 60_000;

/** Info grup dengan cache, supaya pengecekan admin tidak memanggil WhatsApp di setiap pesan. */
export class GroupDirectory {
  private readonly cache = new Map<string, { at: number; value: Promise<GroupMetadata> }>();

  constructor(
    private readonly fetch: (jid: string) => Promise<GroupMetadata>,
    private readonly now = Date.now,
  ) {}

  get(jid: string): Promise<GroupMetadata> {
    const hit = this.cache.get(jid);
    if (hit && this.now() - hit.at < TTL_MS) return hit.value;
    const value = this.fetch(jid);
    this.cache.set(jid, { at: this.now(), value });
    value.catch(() => this.cache.delete(jid)); // kegagalan tidak disimpan
    return value;
  }

  /** Dipanggil saat anggota, admin, atau pengaturan grup berubah. */
  invalidate(jid: string): void {
    this.cache.delete(jid);
  }
}

/** Salah satu dari `ids` (nomor atau LID) adalah admin grup itu. */
export function isGroupAdmin(group: GroupMetadata, ids: (string | null | undefined)[]): boolean {
  const wanted = new Set(ids.filter((id): id is string => !!id).map(jidNormalizedUser));
  return group.participants.some(
    (p) => !!p.admin && [p.id, p.lid, p.phoneNumber].some((id) => !!id && wanted.has(jidNormalizedUser(id))),
  );
}
