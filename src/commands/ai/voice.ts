import { join } from 'node:path';
import { normalizeMessageContent } from 'baileys';
import { formatAnswer } from '../../services/ai/format.js';
import type { VoiceReply } from '../../services/ai/voice.js';
import { toVoiceNote } from '../../services/audio/index.js';
import { withTempDir } from '../../services/media/files.js';
import { cleanSpeech, cutSpeech } from '../../services/tts/text.js';
import type { Command, CommandContext } from '../../types/index.js';
import { extractText } from '../parser.js';

const MAX_AUDIO_SECONDS = 30;

/** Mengembalikan false kalau jawaban tidak bisa (atau tidak cocok) dibacakan. */
async function speak(ctx: CommandContext, answer: string, signal: AbortSignal): Promise<boolean> {
  // Kode dan link tidak berguna kalau dibacakan.
  if (/```|https?:\/\//i.test(answer)) return false;
  const full = cleanSpeech(answer);
  const speech = cutSpeech(full);
  if (!speech) return false;
  try {
    await withTempDir(ctx.config.tempDir, async (dir) => {
      const wav = join(dir, 'speech.wav');
      const info = await ctx.tts.synthesize(speech, wav, signal);
      ctx.logger.info({ info }, 'suara dibuat');
      const note = await toVoiceNote('wav', wav, dir, signal, MAX_AUDIO_SECONDS);
      // `waveform` dibaca Baileys tetapi belum ada di tipenya.
      const content = { audio: note.audio, ptt: true, mimetype: 'audio/ogg; codecs=opus', seconds: note.seconds, waveform: note.waveform };
      await ctx.send(content);
    });
  } catch (error) {
    ctx.logger.warn({ err: error }, 'voice note gagal, kirim teks');
    return false;
  }
  return speech === full; // kalau terpotong, teks lengkapnya tetap dikirim
}

/** Stiker gagal tidak boleh membatalkan jawaban yang sudah terkirim. */
async function react(ctx: CommandContext, { expression }: VoiceReply): Promise<void> {
  try {
    const picked = await ctx.reactions.pick(expression, ctx.chat);
    if (picked) await ctx.send({ sticker: picked.sticker });
  } catch (error) {
    ctx.logger.warn({ err: error }, 'stiker reaksi gagal dikirim');
  }
}

export const aiv: Command = {
  name: 'aiv',
  category: 'AI',
  description: 'Tanya ATRIA, dijawab pakai suara dan stiker',
  usage: 'aiv <pertanyaan>',
  permission: 'all',
  async run(ctx) {
    if (!ctx.ai.manager.configured) {
      await ctx.reply('AI-nya belum diatur pemilik aku nih (｡•́︿•̀｡)');
      return;
    }
    if (!ctx.rawArgs) {
      await ctx.reply(`Mau tanya apa? Tulis begini ya: ${ctx.config.prefix}aiv <pertanyaan> (≧▽≦)`);
      return;
    }
    await ctx.voiceQueue.run(ctx.sender, async (signal) => {
      await ctx.typing().catch(() => {});
      const quoted = normalizeMessageContent(ctx.message.message)?.extendedTextMessage?.contextInfo?.quotedMessage;
      const reply = await ctx.ai.askVoice({
        key: ctx.conversationKey,
        sender: ctx.sender,
        text: ctx.rawArgs,
        quoted: extractText(quoted) || undefined,
      });
      if (!(await speak(ctx, reply.answer, signal))) {
        for (const message of formatAnswer(reply.answer)) await ctx.reply(message);
      }
      await react(ctx, reply);
    });
  },
};
