import { normalizeMessageContent, type WAMessage, type WAMessageContent } from 'baileys';

export interface MediaSource {
  /** Pesan yang bisa langsung diberikan ke downloader Baileys. */
  message: WAMessage;
  size: number;
  /** Media sekali lihat milik pesan yang dibalas. */
  quotedViewOnce: boolean;
}

function mediaOf(content: WAMessageContent | null | undefined) {
  const m = normalizeMessageContent(content);
  return m?.imageMessage || m?.videoMessage || m?.audioMessage || m?.documentMessage || m?.stickerMessage || null;
}

/** Media pada pesan itu sendiri lebih diutamakan daripada media yang dibalas. */
export function findMedia(message: WAMessage): MediaSource | null {
  const direct = mediaOf(message.message);
  if (direct) return { message, size: Number(String(direct.fileLength ?? 0)), quotedViewOnce: false };

  const info = normalizeMessageContent(message.message)?.extendedTextMessage?.contextInfo;
  const quoted = info?.quotedMessage;
  const media = mediaOf(quoted);
  if (!quoted || !media) return null;
  const wrapper = quoted.ephemeralMessage?.message ?? quoted;
  const viewOnce =
    !!(wrapper.viewOnceMessage || wrapper.viewOnceMessageV2 || wrapper.viewOnceMessageV2Extension) ||
    ('viewOnce' in media && !!media.viewOnce);
  return {
    message: {
      key: { remoteJid: message.key.remoteJid, id: info.stanzaId, participant: info.participant, fromMe: false },
      message: quoted,
    },
    size: Number(String(media.fileLength ?? 0)),
    quotedViewOnce: viewOnce,
  };
}
