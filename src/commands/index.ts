import { ai } from './ai/index.js';
import { aiv, tesSuara } from './ai/voice.js';
import { fbdl, igdl, ttdl } from './downloader/index.js';
import { gameCommands } from './game/index.js';
import { playCommands } from './game/play.js';
import { groupCommands } from './group/index.js';
import { socialCommands } from './social/index.js';
import { utilityCommands } from './utility/index.js';
import { owner, ping, runtime, status } from './general/info.js';
import { help, menu } from './general/menu.js';
import { CommandRegistry } from './registry.js';
import { soundAudio, sticker } from './sticker/index.js';
import { stickerCount, stickerInfo, stickerList, stickerSearch } from './sticker/packs.js';

/** Daftarkan command baru di sini. Menu dan help mengikuti otomatis. */
export function createRegistry(): CommandRegistry {
  return new CommandRegistry().register(
    menu, help, ping, runtime, status, owner, ai, aiv, tesSuara, sticker, soundAudio, ttdl, fbdl, igdl,
    stickerList, stickerInfo, stickerCount, stickerSearch,
    ...groupCommands,
    ...utilityCommands,
    ...gameCommands,
    ...playCommands,
    ...socialCommands,
  );
}
