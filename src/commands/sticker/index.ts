import { join } from 'node:path';
import { toVisualizer, toVoiceNote } from '../../services/audio/index.js';
import { probe, type Probe } from '../../services/media/ffmpeg.js';
import { saveStream, tooBig, withTempDir } from '../../services/media/files.js';
import { IMAGE_DEMUXERS, sniffFile, type Demuxer } from '../../services/media/sniff.js';
import { findMedia } from '../../services/media/source.js';
import { imageToSticker, videoToSticker } from '../../services/sticker/index.js';
import type { Command, CommandContext } from '../../types/index.js';
import { UserError } from '../../utils/errors.js';

interface Input {
  path: string;
  dir: string;
  demuxer: Demuxer;
  info: Probe;
  signal: AbortSignal;
}

/** Alur bersama: cari media, antre, unduh, validasi, proses, bersihkan. */
async function processMedia(ctx: CommandContext, usage: string, work: (input: Input) => Promise<void>): Promise<void> {
  const source = findMedia(ctx.message);
  if (!source) {
    await ctx.reply(usage);
    return;
  }
  if (source.quotedViewOnce) throw new UserError('Media sekali lihat tidak aku proses yaa, demi privasi pengirimnya 🌸');
  const { maxFileSize, tempDir } = ctx.config;
  if (source.size > maxFileSize) throw tooBig(maxFileSize);

  await ctx.queue.run(ctx.sender, async (signal) => {
    const key = await ctx.reply('Tunggu sebentar yaa~ aku proses dulu 🐱✨');
    await withTempDir(tempDir, async (dir) => {
      const path = join(dir, 'input');
      await saveStream(await ctx.download(source.message, signal), path, maxFileSize, signal);
      const demuxer = await sniffFile(path);
      if (!demuxer) throw new UserError('Format itu belum bisa aku proses nih (stiker animasi dan HEIC juga belum)~');
      await work({ path, dir, demuxer, info: await probe(demuxer, path, signal), signal });
    });
    if (key) await ctx.edit(key, 'Yatta! Berhasil~ ✨');
  });
}

export const sticker: Command = {
  name: 's',
  aliases: ['sticker', 'stiker'],
  category: 'STICKER',
  description: 'Membuat stiker dari gambar atau video',
  usage: 's (jadi caption, atau balas gambar/video)',
  permission: 'all',
  async run(ctx) {
    const usage = `Kirim gambar/video dengan caption ${ctx.config.prefix}s, atau balas medianya yaa~ 🌸`;
    await processMedia(ctx, usage, async ({ demuxer, path, dir, info, signal }) => {
      if (!info.hasVideo) throw new UserError('Itu bukan gambar atau video nih~');
      const convert = IMAGE_DEMUXERS.has(demuxer) ? imageToSticker : videoToSticker;
      await ctx.send({ sticker: await convert(demuxer, path, dir, signal) });
    });
  },
};

export const soundAudio: Command = {
  name: 'sa',
  category: 'STICKER',
  description: 'Audio jadi voice note, atau stiker gelombang (.sa viz)',
  usage: 'sa [viz] (balas audio)',
  permission: 'all',
  async run(ctx) {
    const visual = ['viz', 'v', 'visual'].includes(ctx.args[0]?.toLowerCase() ?? '');
    const usage = `Balas audionya dengan ${ctx.config.prefix}sa (voice note) atau ${ctx.config.prefix}sa viz (stiker gelombang) yaa~`;
    await processMedia(ctx, usage, async ({ demuxer, path, dir, info, signal }) => {
      if (!info.hasAudio) throw new UserError('Aku tidak menemukan suara di file itu~');
      if (visual) {
        await ctx.send({ sticker: await toVisualizer(demuxer, path, dir, signal) });
        return;
      }
      const note = await toVoiceNote(demuxer, path, dir, signal);
      // `waveform` dibaca Baileys tetapi belum ada di tipenya.
      const content = { audio: note.audio, ptt: true, mimetype: 'audio/ogg; codecs=opus', seconds: note.seconds, waveform: note.waveform };
      await ctx.send(content);
    });
  },
};
