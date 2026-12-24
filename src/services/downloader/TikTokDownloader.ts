import type { Downloader } from './DownloadValidator.js';

export const tiktok: Downloader = {
  name: 'TikTok',
  hosts: new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vt.tiktok.com', 'vm.tiktok.com']),
  extractors: 'TikTok,vm\\.tiktok',
  isShareLink: () => false, // link pendek sudah ditangani extractor vm.tiktok
};
