import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { UserError } from '../../utils/errors.js';

export const tooBig = (maxBytes: number) =>
  new UserError(`Filenya kebesaran~ maksimal ${Math.floor(maxBytes / 1024 / 1024)} MB yaa!`);

/** Streaming ke disk dengan batas ukuran nyata, bukan hanya ukuran yang diklaim pengirim. */
export async function saveStream(source: Readable, path: string, maxBytes: number, signal: AbortSignal): Promise<void> {
  let total = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      total += chunk.length;
      if (total > maxBytes) done(tooBig(maxBytes));
      else done(null, chunk);
    },
  });
  await pipeline(source, limit, createWriteStream(path, { mode: 0o600 }), { signal });
}

/** Folder sementara terisolasi per pekerjaan, selalu dihapus. */
export async function withTempDir<T>(base: string, work: (dir: string) => Promise<T>): Promise<T> {
  await mkdir(base, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(base, 'job-'));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Sisa pekerjaan dari proses yang mati mendadak. */
export async function cleanTempDirs(base: string): Promise<void> {
  const names = await readdir(base).catch(() => []);
  await Promise.all(names.filter((n) => n.startsWith('job-')).map((n) => rm(join(base, n), { recursive: true, force: true })));
}
