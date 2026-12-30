import type { Downloader } from './DownloadValidator.js';

/** Paling lama satu jam, dan siaran langsung ditolak (tidak ada ujungnya). */
export const YOUTUBE_FILTER = '!is_live & duration<=?3600';

export const youtube: Downloader = {
  name: 'YouTube',
  hosts: new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']),
  extractors: 'youtube',
  isShareLink: () => false,
  // YouTube butuh mesin JavaScript; pakai Node yang menjalankan bot ini.
  args: ['--js-runtimes', `node:${process.execPath}`, '--match-filter', YOUTUBE_FILTER],
};
