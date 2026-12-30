import { UserError } from '../../utils/errors.js';

/** Antarmuka yang sama untuk semua platform. */
export interface Downloader {
  name: string;
  hosts: ReadonlySet<string>;
  /** Hanya extractor ini yang boleh dipakai yt-dlp; extractor generik tidak pernah aktif. */
  extractors: string;
  /** Opsi yt-dlp tambahan untuk platform ini. */
  args?: readonly string[];
  /** Link bagikan yang harus diikuti redirect-nya dulu. */
  isShareLink(url: URL): boolean;
}

const MAX_REDIRECTS = 5;

export const findUrl = (text: string): string | undefined => /https?:\/\/[^\s<>"']+/i.exec(text)?.[0];

/** Hanya host platform yang terdaftar, jadi IP, localhost, dan host internal otomatis tertolak. */
export function validateUrl(raw: string, downloader: Downloader): URL {
  const invalid = new UserError(`Itu bukan link ${downloader.name} yang valid nih~`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalid;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !downloader.hosts.has(url.hostname)) throw invalid;
  return url;
}

/** Redirect diikuti manual supaya setiap lompatan divalidasi sebelum dihubungi. */
export async function resolveShareLink(
  url: URL,
  downloader: Downloader,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<URL> {
  let current = url;
  for (let hop = 0; hop < MAX_REDIRECTS && downloader.isShareLink(current); hop++) {
    const response = await request(current, { redirect: 'manual', signal, headers: { 'user-agent': 'Mozilla/5.0' } });
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location) break;
    current = validateUrl(new URL(location, current).href, downloader);
    if (current.pathname.startsWith('/login') || current.pathname.startsWith('/accounts/login')) {
      throw new UserError('Kontennya minta login, jadi aku tidak bisa ambil~');
    }
  }
  if (downloader.isShareLink(current)) {
    throw new UserError(`Link bagikan itu tidak bisa aku buka. Coba salin link asli videonya dari ${downloader.name} yaa~`);
  }
  return current;
}
