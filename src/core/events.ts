import {
  isJidBot,
  isJidBroadcast,
  isJidGroup,
  isJidMetaAI,
  isJidNewsletter,
  isPnUser,
  jidDecode,
  normalizeMessageContent,
  type MessageUpsertType,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
} from 'baileys';
import type { Logger } from 'pino';
import { answer } from '../commands/ai/index.js';
import { extractText, parseCommand } from '../commands/parser.js';
import type { CommandRegistry } from '../commands/registry.js';
import type { Config } from '../config/env.js';
import type { Database } from '../database/index.js';
import { isGroupAdmin, type GroupDirectory } from '../services/group/directory.js';
import { resolveUserId, type Self } from './identity.js';
import { createRateLimiter } from './rate-limit.js';
import { quota } from '../services/limit/tiers.js';
import { dayOf } from '../services/utility/time.js';
import type { JobQueue } from '../queue/index.js';
import type { AiAssistant } from '../services/ai/assistant.js';
import type { Game } from '../services/game/index.js';
import type { Reactions } from '../services/reactions/index.js';
import type { Tts } from '../services/tts/index.js';
import { UserError } from '../utils/errors.js';
import type { BotInfo, Command, CommandContext, Features } from '../types/index.js';

export interface HandlerDeps {
  config: Config;
  db: Database;
  registry: CommandRegistry;
  info: BotInfo;
  logger: Logger;
  send: WASocket['sendMessage'];
  download: CommandContext['download'];
  queue: JobQueue;
  linkPreview: CommandContext['linkPreview'];
  ai: AiAssistant;
  tts: Tts;
  reactions: Reactions;
  voiceQueue: JobQueue;
  game: Game;
  gameQueue: JobQueue;
  typing: (chat: string) => Promise<void>;
  self?: () => Self;
  pnForLid?: (lid: string) => Promise<string | null>;
  groups?: GroupDirectory;
  /** Berjalan untuk setiap pesan masuk, sebelum command. `true` = berhenti di sini. */
  middlewares?: Middleware[];
  features?: Features;
  /** Setelah command berhasil (XP dan streak). */
  onCommand?: (userId: string, pushName: string | null | undefined) => void;
  now?: () => number;
}

export interface Incoming {
  message: WAMessage;
  chat: string;
  userId: string;
  text: string;
  isOwner: boolean;
}

export type Middleware = (incoming: Incoming) => Promise<boolean | void>;

/** fromMe = dikirim dari akun yang ditautkan. Pesan LID membawa nomor telepon di field *Alt. */
export function isOwnerKey(key: WAMessageKey, ownerNumber: string | undefined): boolean {
  if (key.fromMe) return true;
  if (!ownerNumber) return false;
  const ids = key.participant ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt];
  return ids.some((id) => !!id && isPnUser(id) === true && jidDecode(id)?.user === ownerNumber);
}

const CONTENT = ['conversation', 'extendedTextMessage', 'imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage'] as const;

function hasContent(message: WAMessage): boolean {
  const content = normalizeMessageContent(message.message);
  return !!content && CONTENT.some((key) => content[key]);
}

export function createMessageHandler({ config, db, registry, info, logger, send, download, queue, linkPreview, ai, tts, reactions, voiceQueue, game, gameQueue, typing, self = () => ({}), pnForLid = async () => null, groups, middlewares = [], features = {} as Features, onCommand, now }: HandlerDeps) {
  const limit = createRateLimiter(now);
  const seen = new Set<string>();

  /** WhatsApp bisa mengirim ulang event yang sama. */
  function isDuplicate(id: string): boolean {
    if (seen.has(id)) return true;
    seen.add(id);
    if (seen.size > 1000) seen.delete(seen.values().next().value!);
    return false;
  }

  /** Alasan command ditolak, atau null kalau boleh. */
  async function refusal(command: Command, message: WAMessage, chat: string, isOwner: boolean): Promise<string | null> {
    if (command.permission === 'owner') return isOwner ? null : 'Ehehe~ command ini khusus pemilik aku yaa!';
    if (!command.groupOnly && !command.botAdmin && command.permission !== 'admin') return null;
    if (!isJidGroup(chat)) return 'Command ini cuma bisa dipakai di grup yaa~';
    if (!command.botAdmin && (command.permission !== 'admin' || isOwner)) return null;
    const group = await groups?.get(chat).catch((error: unknown) => {
      logger.warn({ err: error }, 'gagal mengambil info grup');
      return undefined;
    });
    if (!group) return 'Aku belum bisa membaca info grup ini. Coba lagi sebentar yaa~';
    const { participant, participantAlt } = message.key;
    if (command.permission === 'admin' && !isOwner && !isGroupAdmin(group, [participant, participantAlt])) {
      return 'Command ini khusus admin grup yaa~';
    }
    if (command.botAdmin && !isGroupAdmin(group, [self().id, self().lid])) return 'Aku harus jadi admin grup dulu yaa~';
    return null;
  }

  async function handle(message: WAMessage): Promise<void> {
    const chat = message.key.remoteJid;
    if (!chat || !message.message || isJidBroadcast(chat) || isJidNewsletter(chat)) return;
    const author = message.key.participant || chat;
    if (isJidBot(author) || isJidMetaAI(author)) return;
    const id = message.key.id;
    // Kiriman bot sendiri tidak pernah diproses, supaya tidak berputar.
    if (id && (db.wasSent(id) || isDuplicate(`${chat}|${id}`))) return;
    info.messagesProcessed++;

    const text = extractText(message.message);
    const isOwner = isOwnerKey(message.key, config.ownerNumber);
    const userId = await resolveUserId(message.key, self(), pnForLid);
    // `.bot off`: grup ini diabaikan sepenuhnya, kecuali pemilik menyalakannya lagi.
    if (isJidGroup(chat) && db.group.settings(chat).botOff && !(isOwner && parseCommand(text, config.prefix)?.name === 'bot')) return;
    // Reaksi, hapus pesan, dan sinkronisasi bukan "pesan" bagi antispam atau AFK.
    if (hasContent(message)) {
      for (const middleware of middlewares) {
        const stop = await middleware({ message, chat, userId, text, isOwner }).catch((error: unknown) => {
          logger.warn({ err: error }, 'middleware gagal');
          return false;
        });
        if (stop) return;
      }
    }
    const parsed = parseCommand(text, config.prefix);

    // Selain command, satu-satunya pemicu AI: teks yang membalas pesan teks kiriman bot.
    const quotedId = normalizeMessageContent(message.message)?.extendedTextMessage?.contextInfo?.stanzaId;
    const followUp = !parsed && !!quotedId && !!text.trim() && db.wasSent(quotedId) && ai.manager.configured && db.isEnabled('ai');
    if (!parsed && !followUp) return;

    /** `trackable`: balasan ke pesan ini boleh memicu AI. Hanya untuk pesan teks. */
    const deliver = async (content: Parameters<typeof send>[1], quoted: boolean, trackable: boolean) => {
      const sent = await send(chat, content, quoted ? { quoted: message } : undefined);
      if (trackable && sent?.key.id) db.markSent(sent.key.id);
      return sent?.key;
    };
    const reply = (value: string) => deliver({ text: value }, true, true);

    const command = parsed ? registry.find(parsed.name) : registry.find('ai');
    // Di grup, command tak dikenal mungkin untuk bot lain: diam dan tidak dihitung.
    if (!command && isJidGroup(chat)) return;
    const allowance = isOwner ? 'ok' : limit(userId);
    if (allowance !== 'ok') {
      if (allowance === 'warn') await reply('Pelan-pelan yaa~ tunggu sebentar dulu 🐢');
      return;
    }
    if (!command) {
      if (!message.key.fromMe) {
        await reply(`Hmm, aku belum kenal command itu~ Coba ${config.prefix}menu yaa! 🐱`);
      }
      return;
    }
    if (!db.isEnabled(command.name)) {
      await reply('Command ini lagi dimatikan dulu yaa~ 🌸');
      return;
    }
    const refused = await refusal(command, message, chat, isOwner);
    if (refused) {
      await reply(refused);
      return;
    }

    const sender = userId;
    const context: CommandContext = {
      ...(parsed ?? { name: 'ai', args: [], rawArgs: text.trim() }),
      isOwner,
      chat,
      sender,
      message,
      reply,
      edit: async (key, value) => {
        await send(chat, { text: value, edit: key });
      },
      send: (content) => deliver(content, true, 'text' in content),
      download,
      queue,
      linkPreview,
      ai,
      tts,
      reactions,
      voiceQueue,
      game,
      gameQueue,
      // Di chat pribadi, pesan akun sendiri dan pesan lawan bicara punya riwayat terpisah.
      features,
      conversationKey: `${chat}|${message.key.fromMe ? 'me' : sender}`,
      typing: () => typing(chat),
      config,
      db,
      registry,
      info,
      logger,
    };
    const costs = typeof command.limit === 'function' ? command.limit(context.args) : !!command.limit;
    const day = dayOf(Date.now(), config.timezone);
    let charged = false;
    if (costs) {
      const { daily, label } = quota(db.social, userId, isOwner, day);
      if (daily !== Infinity) {
        charged = db.social.takeLimit(userId, day, daily);
        if (!charged) {
          await reply(`Limit harianmu habis (${daily}/hari untuk ${label}). Balik lagi besok, atau minta VIP ke pemilik yaa~`);
          return;
        }
      }
    }

    try {
      if (followUp) await answer(context, text.trim());
      else await command.run(context);
      onCommand?.(userId, message.pushName);
      db.recordUsage(sender, command.name);
    } catch (error) {
      // Gagal atau salah pakai tidak memotong limit.
      if (charged) db.social.refundLimit(userId, day);
      if (error instanceof UserError) {
        await reply(error.message);
        return;
      }
      logger.error({ err: error, command: command.name }, 'command gagal');
      await reply('Yahh, ada yang error waktu aku proses itu. Coba lagi sebentar yaa~');
    }
  }

  return async ({ messages, type }: { messages: WAMessage[]; type: MessageUpsertType }): Promise<void> => {
    // 'append' = pesan lama/offline dan kiriman bot sendiri. Jangan dibalas.
    if (type !== 'notify') return;
    await Promise.all(
      messages.map((m) => handle(m).catch((error: unknown) => logger.error({ err: error }, 'gagal memproses pesan'))),
    );
  };
}
