import { mkdir, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import type { Logger } from 'pino';
import { UserError } from '../../utils/errors.js';
import { saveStream, tooBig, withTempDir } from '../media/files.js';
import { translateRpgm, type Progress, type TranslateOptions, type TranslateResult } from './index.js';

export const LANGUAGES = ['id', 'en', 'es', 'fr', 'de'] as const;
export type Language = (typeof LANGUAGES)[number];
const PROGRESS_MS = 15_000;

export interface RpgmRequest {
  user: string;
  fileName: string;
  size: number;
  target: Language;
  download: (signal: AbortSignal) => Promise<Readable>;
  /** Mengubah pesan progres yang sama. */
  progress: (text: string) => Promise<unknown>;
  deliver: (path: string, fileName: string) => Promise<unknown>;
  reply: (text: string) => Promise<unknown>;
}

interface Job {
  user: string;
  name: string;
  status: string;
  controller: AbortController;
  done: Promise<void>;
}

interface Options {
  tempDir: string;
  cacheDb: string;
  maxBytes: number;
  timeoutMs: number;
  logger: Logger;
  translate?: (options: TranslateOptions, onProgress: (p: Progress) => void, signal: AbortSignal) => Promise<TranslateResult>;
  freeBytes?: (dir: string) => Promise<number>;
}

const STAGE = { baca: 'Membaca game', terjemah: 'Menerjemahkan', susun: 'Menyusun ZIP' };
const free = async (dir: string) => {
  const stats = await statfs(dir);
  return stats.bavail * stats.bsize;
};

/** Satu pekerjaan terjemahan untuk seluruh bot, berjalan di belakang layar dengan batas waktunya sendiri. */
export class RpgmJobs {
  private job: Job | undefined;

  constructor(private readonly options: Options) {}

  status(): string {
    return this.job ? `⏳ ${this.job.name}: ${this.job.status}` : 'Tidak ada terjemahan yang berjalan.';
  }

  /** Selesai ketika pekerjaan berjalan selesai (untuk tes dan shutdown). */
  get idle(): Promise<void> {
    return this.job?.done ?? Promise.resolve();
  }

  cancel(user: string, isOwner: boolean): void {
    if (!this.job) throw new UserError('Tidak ada terjemahan yang berjalan~');
    if (!isOwner && this.job.user !== user) throw new UserError('Cuma yang memulai atau pemilik bot yang bisa membatalkan~');
    this.job.controller.abort(new UserError('Terjemahan dibatalkan. Cache tersimpan, kirim ulang untuk melanjutkan.'));
  }

  shutdown(): void {
    this.job?.controller.abort(new UserError('Bot dimatikan'));
  }

  async start(request: RpgmRequest): Promise<void> {
    if (this.job) throw new UserError(`Masih ada terjemahan lain yang berjalan (${this.job.name}). Coba lagi nanti yaa~`);
    const { maxBytes, tempDir } = this.options;
    if (!/\.zip$/i.test(request.fileName)) throw new UserError('Filenya harus .zip yaa~');
    if (request.size > maxBytes) throw tooBig(maxBytes);

    const controller = new AbortController();
    const job: Job = { user: request.user, name: request.fileName, status: 'menyiapkan', controller, done: Promise.resolve() };
    this.job = job; // diisi sebelum `await`, supaya dua permintaan tidak lolos bersamaan
    try {
      await mkdir(tempDir, { recursive: true });
      if ((await (this.options.freeBytes ?? free)(tempDir)) < request.size * 3) {
        throw new UserError('Ruang disk server tidak cukup (perlu 3x ukuran file)');
      }
    } catch (error) {
      this.job = undefined;
      throw error;
    }
    job.done = this.run(job, request).finally(() => (this.job = undefined));
  }

  private async run(job: Job, request: RpgmRequest): Promise<void> {
    const { tempDir, cacheDb, maxBytes, timeoutMs, logger, translate = translateRpgm } = this.options;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([job.controller.signal, timeout]);
    let lastEdit = 0;
    const show = (status: string) => {
      job.status = status;
      if (Date.now() - lastEdit < PROGRESS_MS) return;
      lastEdit = Date.now();
      request.progress(`⏳ ${status}`).catch((error: unknown) => logger.warn({ err: error }, 'pesan progres gagal'));
    };
    try {
      await withTempDir(tempDir, async (dir) => {
        const input = join(dir, 'game.zip');
        const output = join(dir, 'terjemahan.zip');
        show('mengunduh file');
        await saveStream(await request.download(signal), input, maxBytes, signal);
        const result = await translate(
          { input, output, cacheDb, source: 'auto', target: request.target },
          ({ stage, done, total }) => show(`${STAGE[stage]}${total ? ` ${done}/${total}` : ''}`),
          signal,
        );
        signal.throwIfAborted();
        if (result.total && !result.translated) throw new Error('tidak ada teks yang berhasil diterjemahkan (layanan tidak bisa dihubungi?). Coba lagi nanti.');
        const base = request.fileName.replace(/\.zip$/i, '').replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 80) || 'game';
        await request.deliver(output, `${base}_${request.target}.zip`);
        await request.reply(
          [
            `✅ Selesai: ${result.translated}/${result.total} teks, ${result.files} file diubah.`,
            `Gagal diterjemahkan: ${result.failed} · Mungkin terpotong: ${result.long} · Karakter tak didukung: ${result.lost}`,
          ].join('\n'),
        );
      });
    } catch (error) {
      logger.warn({ err: error }, 'terjemahan RPGM gagal');
      const reason = timeout.aborted
        ? 'Kelamaan, dihentikan. Kirim ulang untuk melanjutkan dari cache.'
        : signal.aborted
          ? (signal.reason as Error).message
          : `Gagal: ${(error as Error).message}`.slice(0, 500);
      await request.reply(`❌ ${reason}`).catch((failure: unknown) => logger.warn({ err: failure }, 'pesan gagal tidak terkirim'));
    }
  }
}
