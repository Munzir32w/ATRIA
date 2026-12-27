import { createHash, randomInt } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from 'pino';
import type { Database, StickerRow } from '../../database/index.js';
import { EXPRESSIONS, type Expression } from '../ai/voice.js';
import { withTempDir } from '../media/files.js';
import { sniffFile } from '../media/sniff.js';
import { imageToSticker } from '../sticker/index.js';
import { isWholeWebp, withStickerInfo } from './exif.js';

export const AUTHOR = 'ATRIA AI';
const PACK_SIZE = 60;
const RECENT = 3;

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const title = (expression: string, n: number) =>
  `ATRIA - ${expression[0]!.toUpperCase()}${expression.slice(1)} Collection${n > 1 ? ` ${n}` : ''}`;

export interface SyncResult {
  added: number;
  repaired: number;
  broken: number;
}

/**
 * Katalog stiker reaksi. Sumber: `<sourceDir>/<ekspresi>/*.{webp,png,jpg}` (tidak pernah diubah).
 * Hasil konversi disimpan di `outDir` dan dicatat di database.
 */
export class Reactions {
  constructor(
    private readonly db: Database,
    private readonly sourceDir: string,
    private readonly outDir: string,
    private readonly tempDir: string,
    private readonly logger: Logger,
  ) {}

  /** Menambah gambar baru dan memeriksa file yang terdaftar. Data stiker tidak pernah dihapus. */
  async sync(): Promise<SyncResult> {
    const result: SyncResult = { added: 0, repaired: 0, broken: 0 };
    await mkdir(this.outDir, { recursive: true });
    const known = new Map(this.db.stickers().map((s) => [s.sourceHash, s]));
    const seen = new Set<string>();

    for (const expression of EXPRESSIONS) {
      const folder = join(this.sourceDir, expression);
      const names = (await readdir(folder).catch(() => [])).filter((n) => /\.(webp|png|jpe?g)$/i.test(n)).sort();
      for (const name of names) {
        try {
          const path = join(folder, name);
          const sourceHash = sha256(await readFile(path));
          if (seen.has(sourceHash)) continue; // gambar yang sama persis: cukup satu stiker
          seen.add(sourceHash);
          const row = known.get(sourceHash);
          if (row && row.expression === expression && (await this.read(row))) {
            if (row.status !== 'ok') this.db.setStickerStatus(row.id, 'ok');
            continue;
          }
          // Baru, hasil konversinya hilang/rusak, atau sumbernya dipindah ke ekspresi lain.
          await this.convert(path, sourceHash, expression, row);
          result[row ? 'repaired' : 'added']++;
        } catch (error) {
          result.broken++;
          this.logger.warn({ err: error, file: `${expression}/${name}` }, 'gambar reaksi gagal diproses');
        }
      }
    }
    // Gambar yang diganti atau dihapus tidak dikirim lagi (datanya tetap disimpan). Kalau folder
    // sumbernya kosong sama sekali (salah taruh), stiker yang sudah jadi tetap dipakai.
    for (const row of this.db.stickers()) {
      if (seen.has(row.sourceHash)) continue;
      const status = !seen.size && (await this.read(row)) ? 'ok' : 'missing';
      if (status !== row.status) this.db.setStickerStatus(row.id, status);
    }
    return result;
  }

  /** Acak dari semua pack dengan ekspresi itu, menghindari yang baru dipakai di chat ini. */
  async pick(expression: Expression, chat: string): Promise<{ sticker: Buffer; row: StickerRow } | null> {
    for (const wanted of new Set<Expression>([expression, 'neutral'])) {
      let pool = this.db.usableStickers(wanted);
      while (pool.length) {
        const recent = this.db
          .recentStickers(chat)
          .filter((id) => pool.some((s) => s.id === id))
          .slice(0, Math.min(RECENT, pool.length - 1));
        const fresh = pool.filter((s) => !recent.includes(s.id));
        const row = fresh[randomInt(fresh.length)]!;
        const sticker = await this.read(row);
        if (sticker) {
          this.db.recordSticker(chat, row.id);
          return { sticker, row };
        }
        this.db.setStickerStatus(row.id, 'broken');
        pool = pool.filter((s) => s.id !== row.id);
      }
    }
    return null;
  }

  private async read(row: StickerRow): Promise<Buffer | null> {
    const data = await readFile(join(this.outDir, row.file)).catch(() => null);
    return data && isWholeWebp(data) && sha256(data) === row.sha256 ? data : null;
  }

  private packFor(expression: string): { id: string; title: string } {
    const rows = this.db.stickers();
    for (let n = 1; ; n++) {
      const id = `atria-${expression}-${n}`;
      if (rows.filter((s) => s.packId === id).length < PACK_SIZE) {
        this.db.addPack({ id, title: title(expression, n), author: AUTHOR, kind: 'static', expression });
        return { id, title: title(expression, n) };
      }
    }
  }

  private async convert(path: string, sourceHash: string, expression: Expression, row?: StickerRow): Promise<void> {
    const demuxer = await sniffFile(path);
    if (!demuxer) throw new Error('format gambar tidak dikenal');
    const pack = row?.expression === expression ? { id: row.packId, title: this.db.pack(row.packId)!.title } : this.packFor(expression);
    await withTempDir(this.tempDir, async (dir) => {
      const webp = await imageToSticker(demuxer, path, dir, AbortSignal.timeout(60_000), 'contain');
      const data = withStickerInfo(webp, { id: pack.id, name: pack.title, publisher: AUTHOR });
      const file = `${sourceHash}.webp`;
      // Tulis lalu rename: proses yang mati di tengah jalan tidak meninggalkan file setengah jadi.
      await writeFile(join(this.outDir, `${file}.tmp`), data);
      await rename(join(this.outDir, `${file}.tmp`), join(this.outDir, file));
      this.db.saveSticker({ packId: pack.id, expression, file, sourceHash, sha256: sha256(data), bytes: data.length });
    });
  }
}
