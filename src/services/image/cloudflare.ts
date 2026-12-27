import type { Logger } from 'pino';
import { UserError } from '../../utils/errors.js';
import { fetchBytes } from '../utility/web.js';

/**
 * Saringan kata sederhana untuk permintaan seksual. Bukan jaminan, tetapi mencegah penyalahgunaan
 * yang terang-terangan dari akun WhatsApp pemilik bot.
 */
const BLOCKED =
  /\b(nsfw|nudes?|naked|nudity|porn\w*|hentai|sex|sexual|sexy|seks|seksi|explicit|topless|genitals?|penis|vagina|breasts?|nipples?|payudara|telanjang|bugil|mesum|cabul|erotic|erotis|ecchi|loli\w*|shota\w*|lingerie|memek|kontol|ngentot)\b/i;

export interface ImageConfig {
  accountId: string;
  token: string;
  model: string;
}

export async function generateImage(
  prompt: string,
  config: ImageConfig,
  deps: { request: typeof fetch; logger: Logger; signal: AbortSignal },
): Promise<Buffer> {
  if (BLOCKED.test(prompt)) throw new UserError('Aku tidak membuat gambar seperti itu yaa~ Coba tema lain 🌸');
  const body = await fetchBytes(`https://api.cloudflare.com/client/v4/accounts/${config.accountId}/ai/run/${config.model}`, {
    ...deps,
    init: {
      method: 'POST',
      headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt, steps: 4 }),
      redirect: 'error',
    },
    maxBytes: 10 * 1024 * 1024,
    timeoutMs: 90_000,
  });
  // FLUX membalas JSON berisi base64; model SDXL membalas gambar langsung.
  const image = body[0] === 0x7b ? Buffer.from(String((JSON.parse(body.toString()) as { result?: { image?: unknown } }).result?.image ?? ''), 'base64') : body;
  const jpeg = image[0] === 0xff && image[1] === 0xd8;
  const png = image.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (!jpeg && !png) throw new UserError('Gambarnya gagal dibuat, coba lagi yaa~');
  return image;
}
