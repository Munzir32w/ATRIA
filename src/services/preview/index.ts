import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { prepareWAMessageMedia, type WAMediaUploadFunction, type WAUrlInfo } from 'baileys';
import type { Logger } from 'pino';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { saveStream, withTempDir } from '../media/files.js';
import { IMAGE_DEMUXERS, sniffFile } from '../media/sniff.js';

const TTL_MS = 60 * 60_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ENTITIES: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' };

const meta = (html: string, name: string) =>
  new RegExp(`<meta property="og:${name}" content="([^"]*)"`)
    .exec(html)?.[1]
    ?.replace(/&(amp|quot|#39|lt|gt);/g, (entity) => ENTITIES[entity]!);

export interface PreviewDeps {
  upload: WAMediaUploadFunction;
  tempDir: string;
  logger: Logger;
  request?: typeof fetch;
}

/**
 * Pratinjau link (judul + gambar) dibuat oleh pengirim, jadi bot harus menyusunnya sendiri.
 * HANYA untuk link tetap milik bot: jangan dipakai untuk link dari pengguna (SSRF).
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

  return async (link: string): Promise<WAUrlInfo | null> => {
    const hit = cache.get(link);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    try {
      const signal = AbortSignal.timeout(10_000);
      const page = await request(link, { signal });
      const html = page.ok ? await page.text() : '';
      const title = meta(html, 'title');
      if (!title) return null;
      const info: WAUrlInfo = {
        'canonical-url': meta(html, 'url') ?? link,
        'matched-text': link,
        title,
        description: meta(html, 'description'),
      };
      const image = meta(html, 'image');
      if (image) {
        await addThumbnail(info, image, signal).catch((error: unknown) => logger.warn({ err: error }, 'gambar pratinjau gagal'));
      }
      if (info.jpegThumbnail) cache.set(link, { at: Date.now(), value: info });
      return info;
    } catch (error) {
      logger.warn({ err: error }, 'pratinjau link gagal');
      return null;
    }
  };
}
