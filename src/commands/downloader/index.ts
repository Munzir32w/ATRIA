import { normalizeMessageContent } from 'baileys';
import { downloadAudio, downloadVideo } from '../../services/downloader/DownloaderManager.js';
import { findUrl, resolveShareLink, validateUrl, type Downloader } from '../../services/downloader/DownloadValidator.js';
import { facebook } from '../../services/downloader/FacebookDownloader.js';
import { instagram } from '../../services/downloader/InstagramDownloader.js';
import { tiktok } from '../../services/downloader/TikTokDownloader.js';
import { twitter } from '../../services/downloader/TwitterDownloader.js';
import { youtube } from '../../services/downloader/YoutubeDownloader.js';
import { UserError } from '../../utils/errors.js';
import { withTempDir } from '../../services/media/files.js';
import type { Command, CommandContext } from '../../types/index.js';
import { extractText } from '../parser.js';

/** Link dari argumen, atau dari pesan yang dibalas. */
function linkFrom(ctx: CommandContext): string | undefined {
  const quoted = normalizeMessageContent(ctx.message.message)?.extendedTextMessage?.contextInfo?.quotedMessage;
  return findUrl(ctx.rawArgs) ?? findUrl(extractText(quoted));
}

function downloadCommand(name: string, alias: string | null, downloader: Downloader, kind: 'video' | 'audio' = 'video'): Command {
  const what = kind === 'audio' ? 'MP3' : 'video';
  return {
    name,
    ...(alias && { aliases: [alias] }),
    category: 'DOWNLOADER',
    limit: true,
    description: `Mengunduh ${what} ${downloader.name}`,
    usage: `${name} <link>`,
    permission: 'all',
    async run(ctx) {
      const raw = linkFrom(ctx);
      if (!raw) throw new UserError(`Kirim link-nya juga yaa~ contoh: ${ctx.config.prefix}${name} https://...`);
      const url = validateUrl(raw, downloader);
      await ctx.queue.run(ctx.sender, async (signal) => {
        const key = await ctx.reply(`Tunggu sebentar yaa~ aku ambil ${what}-nya dari ${downloader.name} 🐱✨`);
        await withTempDir(ctx.config.tempDir, async (dir) => {
          const target = await resolveShareLink(url, downloader, signal);
          const args = [target.href, downloader.extractors, dir, ctx.config.maxDownloadSize, signal, downloader.args] as const;
          try {
            if (kind === 'audio') {
              const { path, title } = await downloadAudio(...args);
              // Sebagai dokumen, supaya judulnya terlihat sebagai nama file.
              await ctx.send({ document: { url: path }, mimetype: 'audio/mpeg', fileName: `${title}.mp3` });
            } else {
              // Thumbnail dibuat Baileys dari videonya (lewat FFmpeg).
              await ctx.send({ video: { url: await downloadVideo(...args) }, mimetype: 'video/mp4', caption: 'Nih videonya~ ✨' });
            }
          } catch (error) {
            // Penyebab teknis hanya masuk log; pengguna mendapat pesan singkat.
            ctx.logger.warn({ err: error, cause: (error as Error).cause }, 'unduhan gagal');
            throw error;
          }
        });
        if (key) await ctx.edit(key, 'Yatta! Berhasil~ ✨');
      });
    },
  };
}

export const ttdl = downloadCommand('ttdl', 'tt', tiktok);
export const fbdl = downloadCommand('fbdl', 'fb', facebook);
export const igdl = downloadCommand('igdl', 'ig', instagram);
export const xdl = downloadCommand('xdl', 'x', twitter);
export const ytdl = downloadCommand('ytdl', 'yt', youtube);
export const ytmp3 = downloadCommand('ytmp3', 'yta', youtube, 'audio');
