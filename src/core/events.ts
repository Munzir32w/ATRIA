import {
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isPnUser,
  jidDecode,
  type MessageUpsertType,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
} from 'baileys';
import type { Logger } from 'pino';
import { extractText, parseCommand } from '../commands/parser.js';
import type { CommandRegistry } from '../commands/registry.js';
import type { Config } from '../config/env.js';
import type { Database } from '../database/index.js';
import type { JobQueue } from '../queue/index.js';
import { UserError } from '../utils/errors.js';
import type { BotInfo, CommandContext } from '../types/index.js';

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
}

/** fromMe = dikirim dari akun yang ditautkan. Pesan LID membawa nomor telepon di field *Alt. */
export function isOwnerKey(key: WAMessageKey, ownerNumber: string | undefined): boolean {
  if (key.fromMe) return true;
  if (!ownerNumber) return false;
  const ids = key.participant ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt];
  return ids.some((id) => !!id && isPnUser(id) === true && jidDecode(id)?.user === ownerNumber);
}

export function createMessageHandler({ config, db, registry, info, logger, send, download, queue, linkPreview }: HandlerDeps) {
  async function handle(message: WAMessage): Promise<void> {
    const chat = message.key.remoteJid;
    if (!chat || !message.message || isJidBroadcast(chat) || isJidNewsletter(chat)) return;
    info.messagesProcessed++;

    const parsed = parseCommand(extractText(message.message), config.prefix);
    if (!parsed) return;

    const reply = async (text: string) => (await send(chat, { text }, { quoted: message }))?.key;
    const command = registry.find(parsed.name);
    if (!command) {
      // Di grup diam saja: bisa jadi command untuk bot lain.
      if (!isJidGroup(chat) && !message.key.fromMe) {
        await reply(`Hmm, aku belum kenal command itu~ Coba ${config.prefix}menu yaa! 🐱`);
      }
      return;
    }
    if (!db.isEnabled(command.name)) {
      await reply('Command ini lagi dimatikan dulu yaa~ 🌸');
      return;
    }
    const isOwner = isOwnerKey(message.key, config.ownerNumber);
    if (command.permission === 'owner' && !isOwner) {
      await reply('Ehehe~ command ini khusus pemilik aku yaa!');
      return;
    }

    const sender = message.key.participant || chat;
    const context: CommandContext = {
      ...parsed,
      isOwner,
      chat,
      sender,
      message,
      reply,
      edit: async (key, text) => {
        await send(chat, { text, edit: key });
      },
      send: async (content) => {
        await send(chat, content, { quoted: message });
      },
      download,
      queue,
      linkPreview,
      config,
      db,
      registry,
      info,
    };
    try {
      await command.run(context);
      db.recordUsage(sender, command.name);
    } catch (error) {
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
