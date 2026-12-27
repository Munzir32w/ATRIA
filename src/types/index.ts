import type { Readable } from 'node:stream';
import type { AnyMessageContent, WAMessage, WAMessageKey, WAUrlInfo } from 'baileys';
import type { Logger } from 'pino';
import type { CommandRegistry } from '../commands/registry.js';
import type { Config } from '../config/env.js';
import type { Database } from '../database/index.js';
import type { Dependencies } from '../platform/index.js';
import type { AiAssistant } from '../services/ai/assistant.js';
import type { Game } from '../services/game/index.js';
import type { Sessions } from '../services/game/sessions.js';
import type { GroupApi } from '../services/group/actions.js';
import type { GroupDirectory } from '../services/group/directory.js';
import type { RpgmJobs } from '../services/rpgm/job.js';
import type { AniList } from '../services/waifu/anilist.js';
import type { Claims } from '../services/waifu/claims.js';
import type { Self } from '../core/identity.js';
import type { JobQueue } from '../queue/index.js';
import type { Reactions } from '../services/reactions/index.js';
import type { Tts } from '../services/tts/index.js';

export type ConnectionStatus = 'connecting' | 'online' | 'offline';

export interface BotInfo {
  version: string;
  status: ConnectionStatus;
  messagesProcessed: number;
  dependencies: Dependencies;
}

export interface PreviewCard {
  title: string;
  description: string;
  image: string;
}

/** Layanan untuk command grup, utilitas, permainan, dan sosial. */
export interface Features {
  groupApi: GroupApi;
  groups: GroupDirectory;
  sessions: Sessions;
  cooldowns: Map<string, number>;
  /** Untuk layanan web luar. */
  request: typeof fetch;
  /** Folder bank soal. */
  bankDir: string;
  self: () => Self;
  anilist: AniList;
  claims: Claims;
  rpgm: RpgmJobs;
  /** ID tetap seseorang dari JID mention atau balasan. */
  userId: (jid: string) => Promise<string>;
}

export interface CommandContext {
  features: Features;
  args: string[];
  rawArgs: string;
  isOwner: boolean;
  chat: string;
  sender: string;
  message: WAMessage;
  reply(text: string): Promise<WAMessageKey | undefined>;
  edit(key: WAMessageKey, text: string): Promise<void>;
  send(content: AnyMessageContent): Promise<WAMessageKey | undefined>;
  download(message: WAMessage, signal: AbortSignal): Promise<Readable>;
  queue: JobQueue;
  /** Hanya untuk link tetap milik bot. */
  /** `card`: pratinjau disusun dari data yang sudah ada, tanpa membaca halamannya. */
  linkPreview(link: string, card?: PreviewCard): Promise<WAUrlInfo | null>;
  ai: AiAssistant;
  tts: Tts;
  reactions: Reactions;
  /** Antrean `.aiv`, terpisah supaya menunggu AI/TTS tidak menahan pekerjaan media. */
  voiceQueue: JobQueue;
  game: Game;
  /** Antrean `.mancing` dan `.gacha`: satu undian per pengguna. */
  gameQueue: JobQueue;
  /** Riwayat AI terpisah per chat dan per pengirim. */
  conversationKey: string;
  typing(): Promise<void>;
  config: Config;
  db: Database;
  registry: CommandRegistry;
  info: BotInfo;
  logger: Logger;
}

/** Urutan di sini adalah urutan di menu. */
export const CATEGORIES = {
  GENERAL: 'GENERAL',
  AI: 'AI',
  DOWNLOADER: 'DOWNLOADER',
  STICKER: 'STICKER',
  GROUP: 'GROUP MANAGEMENT',
  UTILITY: 'UTILITIES',
  GAME: 'GAMES',
  SOCIAL: 'SOCIAL',
} as const;

export interface Command {
  name: string;
  aliases?: string[];
  category: keyof typeof CATEGORIES;
  description: string;
  usage?: string;
  /** `admin`: admin grup (pemilik bot selalu lolos). Otomatis hanya di grup. */
  permission: 'all' | 'admin' | 'owner';
  /** Memakai satu limit harian (boleh bergantung argumen). */
  limit?: boolean | ((args: string[]) => boolean);
  groupOnly?: boolean;
  /** Akun bot harus admin grup. Otomatis hanya di grup. */
  botAdmin?: boolean;
  run(ctx: CommandContext): Promise<void>;
}
