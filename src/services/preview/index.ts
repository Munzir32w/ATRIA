import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { prepareWAMessageMedia, type WAMediaUploadFunction, type WAUrlInfo } from 'baileys';
import type { Logger } from 'pino';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { saveStream, withTempDir } from '../media/files.js';
import { IMAGE_DEMUXERS, sniffFile } from '../media/sniff.js';
import { BASE_URL } from '../atria-play/client.js';

const TTL_MS = 60 * 60_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ENTITIES: Record<string, string> = { amp: '&', quot: '"', lt: '<', gt: '>' };
const MAX_CACHE = 50; // tiap hasil mancing punya URL sendiri
// Di halaman ini gambar pratinjau harus dari domainnya sendiri.
const SAME_ORIGIN_IMAGE = [new URL(BASE_URL).origin];

function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|quot|lt|gt));/gi, (entity, dec, hex, name: string) => {
    if (name) return ENTITIES[name.toLowerCase()]!;
    const code = parseInt(dec ?? hex, dec ? 10 : 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

const allowedImage = (link: string, image: string) =>
  !SAME_ORIGIN_IMAGE.includes(new URL(link).origin) || URL.parse(image)?.origin === new URL(link).origin;

const meta = (html: string, name: string) => {
  const value = new RegExp(`<meta property="og:${name}" content="([^"]*)"`).exec(html)?.[1];
  return value === undefined ? undefined : decode(value);
};

export interface PreviewDeps {
  upload: WAMediaUploadFunction;
  tempDir: string;
  logger: Logger;
  request?: typeof fetch;
}

/**
 * Pratinjau link (judul + gambar) dibuat oleh pengirim, jadi bot harus menyusunnya sendiri.
 * HANYA untuk link yang disusun bot (repo, ATRIA Play, AniList): jangan untuk link dari pengguna (SSRF).
 */
export function createLinkPreview({ upload, tempDir, logger, request = fetch }: PreviewDeps) {
  const cache = new Map<string, { at: number; value: WAUrlInfo }>();

  async function addThumbnail(info: WAUrlInfo, image: string, signal: AbortSignal): Promise<void> {
    await withTempDir(tempDir, async (dir) => {
      const response = await request(image, { signal });
      if (!response.ok || !response.body) throw new Error(`gambar pratinjau: HTTP ${response.status}`);
      const source = join(dir, 'source');
      await saveStream(Readable.fromWeb(response.body as ReadableStream), source, MAX_IMAGE_BYTES, signal);
      const demuxer = await sniffFile(source);
      if (!demuxer || !IMAGE_DEMUXERS.has(demuxer)) throw new Error('gambar pratinjau: format tidak didukung');
      await probe(demuxer, source, signal); // menolak resolusi raksasa

      const small = join(dir, 'small.jpg');
      const large = join(dir, 'large.jpg');
      await ffmpeg(demuxer, source, ['-vf', 'scale=192:-2', '-frames:v', '1', '-update', '1', small], signal);
      await ffmpeg(demuxer, source, ['-vf', "scale='min(1200,iw)':-2", '-frames:v', '1', '-q:v', '3', '-update', '1', large], signal);
      info.jpegThumbnail = await readFile(small);

      // Versi besar (gambar di atas teks). Kalau upload gagal, yang kecil tetap tampil.
      const { width, height } = await probe('jpeg_pipe', large, signal);
      const content = { image: await readFile(large), jpegThumbnail: info.jpegThumbnail.toString('base64'), width, height };
      const { imageMessage } = await prepareWAMessageMedia(content, { upload, mediaTypeOverride: 'thumbnail-link' });
      info.highQualityThumbnail = imageMessage ?? undefined;
    });
  }

  return async (link: string, card?: { title: string; description: string; image: string }): Promise<WAUrlInfo | null> => {
    const hit = cache.get(link);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    try {
      // Kartu hasil undian bisa lambat dibuat server.
      const signal = AbortSignal.timeout(20_000);
      const page = card ? null : await request(link, { signal });
      const html = page?.ok ? await page.text() : '';
      const title = card?.title ?? meta(html, 'title');
      if (!title) return null;
      const info: WAUrlInfo = {
        'canonical-url': meta(html, 'url') ?? link,
        'matched-text': link,
        title,
        description: card?.description ?? meta(html, 'description'),
      };
      const image = card?.image ?? meta(html, 'image');
      if (image && allowedImage(link, image)) {
        await addThumbnail(info, image, signal).catch((error: unknown) => logger.warn({ err: error }, 'gambar pratinjau gagal'));
      }
      if (info.jpegThumbnail) {
        cache.set(link, { at: Date.now(), value: info });
        if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
      }
      return info;
    } catch (error) {
      logger.warn({ err: error }, 'pratinjau link gagal');
      return null;
    }
  };
}
