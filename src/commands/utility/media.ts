import { join } from 'node:path';
import { findMedia } from '../../services/media/source.js';
import { saveStream, tooBig, withTempDir } from '../../services/media/files.js';
import { sniffFile, type Demuxer } from '../../services/media/sniff.js';
import type { CommandContext } from '../../types/index.js';
import { UserError } from '../../utils/errors.js';

interface Input {
  path: string;
  dir: string;
  demuxer: Demuxer;
  signal: AbortSignal;
}

/** Unduh media pesan (atau yang dibalas) ke folder sementara, lewat antrean media. */
export async function withMedia(ctx: CommandContext, usage: string, work: (input: Input) => Promise<void>): Promise<void> {
  const source = findMedia(ctx.message);
  if (!source) throw new UserError(usage);
  if (source.quotedViewOnce) throw new UserError('Media sekali lihat tidak aku proses yaa, demi privasi pengirimnya 🌸');
  const { maxFileSize, tempDir } = ctx.config;
  if (source.size > maxFileSize) throw tooBig(maxFileSize);

  await ctx.queue.run(ctx.sender, async (signal) => {
    await ctx.typing().catch(() => {});
    await withTempDir(tempDir, async (dir) => {
      const path = join(dir, 'input');
      await saveStream(await ctx.download(source.message, signal), path, maxFileSize, signal);
      const demuxer = await sniffFile(path);
      if (!demuxer) throw new UserError('Format itu belum bisa aku proses (stiker animasi dan HEIC juga belum)~');
      await work({ path, dir, demuxer, signal });
    });
  });
}
