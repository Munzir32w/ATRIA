import { ai } from './ai/index.js';
import { fbdl, igdl, ttdl } from './downloader/index.js';
import { owner, ping, runtime, status } from './general/info.js';
import { help, menu } from './general/menu.js';
import { CommandRegistry } from './registry.js';
import { soundAudio, sticker } from './sticker/index.js';

/** Daftarkan command baru di sini. Menu dan help mengikuti otomatis. */
export function createRegistry(): CommandRegistry {
  return new CommandRegistry().register(menu, help, ping, runtime, status, owner, ai, sticker, soundAudio, ttdl, fbdl, igdl);
}
