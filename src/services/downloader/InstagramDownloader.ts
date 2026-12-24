import type { Downloader } from './DownloadValidator.js';

export const instagram: Downloader = {
  name: 'Instagram',
  hosts: new Set(['instagram.com', 'www.instagram.com']),
  extractors: 'Instagram',
  isShareLink: (url) => url.pathname.startsWith('/share/'),
};
