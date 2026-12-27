import { join } from 'node:path';
import { toStickerSound, toVisualizer, toVoiceNote } from '../../services/audio/index.js';
import { probe, type Probe } from '../../services/media/ffmpeg.js';
import { saveStream, tooBig, withTempDir } from '../../services/media/files.js';
import { IMAGE_DEMUXERS, sniffFile, type Demuxer } from '../../services/media/sniff.js';
import { findMedia } from '../../services/media/source.js';
import { imageToSticker, videoToSoundSticker, videoToSticker } from '../../services/sticker/index.js';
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
async function processMedia(ctx: CommandContext, usage: string, work: (input: Input) => Promise<string | void>): Promise<void> {
  const source = findMedia(ctx.message);
  if (!source) throw new UserError(usage);
  if (source.quotedViewOnce) throw new UserError('Media sekali lihat tidak aku proses yaa, demi privasi pengirimnya 🌸');
  const { maxFileSize, tempDir } = ctx.config;
  if (source.size > maxFileSize) throw tooBig(maxFileSize);

  await ctx.queue.run(ctx.sender, async (signal) => {
    const key = await ctx.reply('Tunggu sebentar yaa~ aku proses dulu 🐱✨');
    const note = await withTempDir(tempDir, async (dir) => {
      const path = join(dir, 'input');
      await saveStream(await ctx.download(source.message, signal), path, maxFileSize, signal);
      const demuxer = await sniffFile(path);
      if (!demuxer) throw new UserError('Format itu belum bisa aku proses nih (stiker animasi dan HEIC juga belum)~');
      return work({ path, dir, demuxer, info: await probe(demuxer, path, signal), signal });
    });
    if (key) await ctx.edit(key, `Yatta! Berhasil~ ✨${note ? `\n${note}` : ''}`);
  });
}

export const sticker: Command = {
  name: 's',
  limit: true,
  aliases: ['sticker', 'stiker'],
  category: 'STICKER',
  description: 'Membuat stiker dari gambar atau video',
  usage: 's (jadi caption, atau balas gambar/video)',
  permission: 'all',
  async run(ctx) {
    const usage = `Kirim gambar/video dengan caption ${ctx.config.prefix}s, atau balas medianya yaa~ 🌸`;
    await processMedia(ctx, usage, async ({ demuxer, path, dir, info, signal }) => {
      if (!info.hasVideo) throw new UserError('Itu bukan gambar atau video nih~');
      if (IMAGE_DEMUXERS.has(demuxer)) await ctx.send({ sticker: await imageToSticker(demuxer, path, dir, signal) });
      else await ctx.send({ sticker: (await videoToSticker(demuxer, path, dir, signal)).sticker });
    });
  },
};

const SOUND_SECONDS = 30; // batas WhatsApp untuk suara stiker

export const soundAudio: Command = {
  name: 'sa',
  limit: true,
  category: 'STICKER',
  description: 'Stiker bersuara dari video atau audio (.sa vn = voice note)',
  usage: 'sa [vn] (balas video/audio, atau jadi caption video)',
  permission: 'all',
  async run(ctx) {
    const { prefix } = ctx.config;
    const voiceNote = ctx.args[0]?.toLowerCase() === 'vn';
    const usage = `Kirim video dengan caption ${prefix}sa, atau balas video/audio dengan ${prefix}sa yaa~ 🎵`;
    await processMedia(ctx, usage, async ({ demuxer, path, dir, info, signal }) => {
      if (!info.hasAudio) throw new UserError(`Tidak ada suaranya nih~ Kalau mau stiker biasa pakai ${prefix}s yaa!`);
      if (voiceNote) {
        const note = await toVoiceNote(demuxer, path, dir, signal);
        // `waveform` dibaca Baileys tetapi belum ada di tipenya.
        const content = { audio: note.audio, ptt: true, mimetype: 'audio/ogg; codecs=opus', seconds: note.seconds, waveform: note.waveform };
        await ctx.send(content);
        return;
      }
      const seconds = Math.min(Math.ceil(info.duration) || SOUND_SECONDS, SOUND_SECONDS);
      const make = info.hasVideo && !IMAGE_DEMUXERS.has(demuxer) ? videoToSoundSticker : toVisualizer;
      const milliseconds = Math.round(Math.min(info.duration || seconds, seconds) * 1000);
      const { sticker, px, fps } = await make(demuxer, path, dir, signal, seconds, milliseconds);
      const sound = await toStickerSound(demuxer, path, dir, seconds, signal);
      await ctx.send({ sticker, sound, width: px, height: px });
      const notes = [
        info.duration > seconds + 0.5 ? `(aku ambil ${seconds} detik pertama yaa~)` : '',
        // Video ramai: beri tahu apa yang diturunkan supaya muat.
        make === videoToSoundSticker && (px < 512 || fps < 15) ? `(gambarnya ramai, jadi ${px}px ${fps}fps supaya muat)` : '',
      ];
      return notes.filter(Boolean).join('\n');
    });
  },
};
