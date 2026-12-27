import { randomInt } from 'node:crypto';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Waifu } from '../../database/social.js';
import { UserError } from '../../utils/errors.js';
import { fetchBytes } from '../utility/web.js';

const QUERY = `query ($page: Int) { Page(page: $page, perPage: 50) { characters(sort: FAVOURITES_DESC) {
  id name { full } gender age siteUrl image { large }
  media(perPage: 1, sort: POPULARITY_DESC) { nodes { isAdult title { romaji } } } } } }`;
const PAGES = 60; // 3.000 karakter paling disukai
const CACHE_MS = 60 * 60_000;

const RESPONSE = z.object({
  data: z.object({
    Page: z.object({
      characters: z.array(
        z.object({
          id: z.number().int(),
          name: z.object({ full: z.string() }),
          gender: z.string().nullish(),
          age: z.string().nullish(),
          siteUrl: z.string(),
          image: z.object({ large: z.string().nullish() }),
          media: z.object({ nodes: z.array(z.object({ isAdult: z.boolean().nullish(), title: z.object({ romaji: z.string().nullish() }) })) }),
        }),
      ),
    }),
  }),
});
type Raw = z.infer<typeof RESPONSE>['data']['Page']['characters'][number];

export type Card = Waifu & { image: string };

/**
 * Permainan ini bernuansa romantis, jadi hanya karakter yang tercatat berumur 18 tahun ke atas.
 * Umur kosong atau rentang yang mulai di bawah 18 tidak lolos.
 */
export function isAdultAge(age: string | null | undefined): boolean {
  const first = /^\s*(\d{1,5})/.exec(age ?? '')?.[1];
  return first !== undefined && Number(first) >= 18;
}

function toCard(raw: Raw, kind: Waifu['kind']): Card | null {
  const media = raw.media.nodes[0];
  const image = raw.image.large;
  if (raw.gender !== (kind === 'waifu' ? 'Female' : 'Male') || !isAdultAge(raw.age) || media?.isAdult) return null;
  if (!raw.siteUrl.startsWith('https://anilist.co/character/') || !image?.startsWith('https://s4.anilist.co/')) return null;
  return { charId: raw.id, kind, name: raw.name.full.slice(0, 80), series: (media?.title.romaji ?? '-').slice(0, 120), url: raw.siteUrl, image };
}

export class AniList {
  private readonly pages = new Map<number, { at: number; characters: Raw[] }>();

  constructor(
    private readonly request: typeof fetch,
    private readonly logger: Logger,
    private readonly pickPage: () => number = () => randomInt(1, PAGES + 1),
  ) {}

  async random(kind: Waifu['kind'], signal: AbortSignal): Promise<Card> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const cards = (await this.page(this.pickPage(), signal)).flatMap((raw) => toCard(raw, kind) ?? []);
      if (cards.length) return cards[randomInt(cards.length)]!;
    }
    throw new UserError('Belum nemu karakter yang cocok, coba lagi yaa~');
  }

  /** Halaman disimpan sejam: AniList membatasi jumlah permintaan per menit. */
  private async page(page: number, signal: AbortSignal): Promise<Raw[]> {
    const hit = this.pages.get(page);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.characters;
    const body = await fetchBytes('https://graphql.anilist.co', {
      request: this.request,
      logger: this.logger,
      signal,
      init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: QUERY, variables: { page } }) },
    });
    const parsed = RESPONSE.safeParse(JSON.parse(body.toString()));
    if (!parsed.success) {
      this.logger.warn({ err: parsed.error }, 'respons AniList tidak dikenal');
      throw new UserError('AniList lagi bermasalah, coba lagi sebentar yaa~');
    }
    const characters = parsed.data.data.Page.characters;
    this.pages.set(page, { at: Date.now(), characters });
    return characters;
  }
}
