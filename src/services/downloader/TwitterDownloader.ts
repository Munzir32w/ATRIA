import type { Downloader } from './DownloadValidator.js';

export const twitter: Downloader = {
  name: 'X (Twitter)',
  hosts: new Set(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com']),
  extractors: 'twitter',
  isShareLink: () => false,
};
