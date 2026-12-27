import { normalizeMessageContent } from 'baileys';
import { downloadVideo } from '../../services/downloader/DownloaderManager.js';
import { findUrl, resolveShareLink, validateUrl, type Downloader } from '../../services/downloader/DownloadValidator.js';
import { facebook } from '../../services/downloader/FacebookDownloader.js';
import { instagram } from '../../services/downloader/InstagramDownloader.js';
import { tiktok } from '../../services/downloader/TikTokDownloader.js';
import { twitter } from '../../services/downloader/TwitterDownloader.js';
import { UserError } from '../../utils/errors.js';
import { withTempDir } from '../../services/media/files.js';
import type { Command, CommandContext } from '../../types/index.js';
import { extractText } from '../parser.js';

/** Link dari argumen, atau dari pesan yang dibalas. */
function linkFrom(ctx: CommandContext): string | undefined {
  const quoted = normalizeMessageContent(ctx.message.message)?.extendedTextMessage?.contextInfo?.quotedMessage;
  return findUrl(ctx.rawArgs) ?? findUrl(extractText(quoted));
}

function downloadCommand(name: string, alias: string | null, downloader: Downloader): Command {
  return {
    name,
    ...(alias && { aliases: [alias] }),
    category: 'DOWNLOADER',
    limit: true,
    description: `Mengunduh video ${downloader.name}`,
    usage: `${name} <link>`,
    permission: 'all',
    async run(ctx) {
      const raw = linkFrom(ctx);
      if (!raw) throw new UserError(`Kirim link-nya juga yaa~ contoh: ${ctx.config.prefix}${name} https://...`);
      const url = validateUrl(raw, downloader);
      await ctx.queue.run(ctx.sender, async (signal) => {
        const key = await ctx.reply(`Tunggu sebentar yaa~ aku ambil videonya dari ${downloader.name} 🐱✨`);
        await withTempDir(ctx.config.tempDir, async (dir) => {
          const target = await resolveShareLink(url, downloader, signal);
          const path = await downloadVideo(target.href, downloader.extractors, dir, ctx.config.maxDownloadSize, signal);
          // Thumbnail dibuat Baileys dari videonya (lewat FFmpeg).
          await ctx.send({ video: { url: path }, mimetype: 'video/mp4', caption: 'Nih videonya~ ✨' });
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
