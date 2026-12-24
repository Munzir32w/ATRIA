import type { Downloader } from './DownloadValidator.js';

export const facebook: Downloader = {
  name: 'Facebook',
  hosts: new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.watch']),
  extractors: 'facebook,facebook:reel,FacebookPluginsVideo',
  isShareLink: (url) => url.hostname === 'fb.watch' || url.pathname.startsWith('/share/'),
};
