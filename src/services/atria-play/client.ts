import type { Logger } from 'pino';
import { z } from 'zod';
import { UserError } from '../../utils/errors.js';

export const BASE_URL = 'https://atria-play.hatchable.site';
const TIMEOUT_MS = 45_000;
const CATALOG_TTL_MS = 10 * 60_000;

const text = z.string().trim().max(120).nullish();
const amount = z.number().nonnegative().max(1e9).nullish();
const DRAW = z.object({
  name: z.string().trim().min(1).max(80),
  // Hanya halaman website ini yang boleh diteruskan ke pengguna dan pratinjau.
  url: z.string().startsWith(`${BASE_URL}/`).max(300).regex(/^\S+$/),
  rarity: text,
  habitat: text,
  category: text,
  size: amount,
  weight: amount,
  sell_price: amount,
});
export type Draw = z.infer<typeof DRAW>;

const CATALOG = z.array(z.object({ name: z.string() }));

const unreachable = (cause?: unknown) => new UserError('Gagal terhubung ke ATRIA Play, coba lagi sebentar ya~', { cause });

export class AtriaPlay {
  private catalog?: { at: number; names: string[] };

  constructor(
    private readonly key: string | undefined,
    private readonly logger: Logger,
    private readonly request: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return !!this.key;
  }

  /** Server yang mengundi. Tidak pernah diulang otomatis: tiap undian membuat gambar baru di server. */
  draw(kind: 'fishing' | 'gacha', signal: AbortSignal): Promise<Draw> {
    return this.call(`/api/play/${kind}`, DRAW, signal, { method: 'POST', headers: { 'x-bot-key': this.key! } });
  }

  async fishNames(): Promise<string[]> {
    if (!this.catalog || Date.now() - this.catalog.at > CATALOG_TTL_MS) {
      const fish = await this.call('/api/public/fish', CATALOG, AbortSignal.timeout(TIMEOUT_MS), {});
      this.catalog = { at: Date.now(), names: fish.map((f) => f.name) };
    }
    return this.catalog.names;
  }

  private async call<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal, init: RequestInit): Promise<T> {
    let status: number | undefined;
    try {
      // `redirect: 'error'`: kunci tidak boleh ikut terkirim ke alamat lain.
      const response = await this.request(BASE_URL + path, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });
      status = response.status;
      if (status === 409) throw new UserError('Kolamnya masih kosong, coba lagi nanti');
      if (!response.ok) throw new Error(`HTTP ${status}`);
      return schema.parse(await response.json());
    } catch (error) {
      if (error instanceof UserError) throw error;
      this.logger.warn({ err: error, path, status }, 'ATRIA Play gagal');
      throw unreachable(error);
    }
  }
}
