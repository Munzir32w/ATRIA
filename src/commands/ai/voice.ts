import { UserError } from '../../utils/errors.js';
import { dirname, join } from 'node:path';
import { normalizeMessageContent } from 'baileys';
import { formatAnswer } from '../../services/ai/format.js';
import type { VoiceReply } from '../../services/ai/voice.js';
import { toVoiceNote } from '../../services/audio/index.js';
import { withTempDir } from '../../services/media/files.js';
import { cleanSpeech, cutSpeech } from '../../services/tts/text.js';
import type { Command, CommandContext } from '../../types/index.js';
import { extractText } from '../parser.js';

const MAX_AUDIO_SECONDS = 30;

export async function sendVoice(ctx: CommandContext, text: string, signal: AbortSignal, source?: string): Promise<void> {
  await withTempDir(ctx.config.tempDir, async (dir) => {
    const wav = join(dir, 'speech.wav');
    const info = await ctx.tts.synthesize(text, wav, signal, source);
    ctx.logger.info({ info, source }, 'suara dibuat');
    const note = await toVoiceNote('wav', wav, dir, signal, MAX_AUDIO_SECONDS);
    // `waveform` dibaca Baileys tetapi belum ada di tipenya.
    const content = { audio: note.audio, ptt: true, mimetype: 'audio/ogg; codecs=opus', seconds: note.seconds, waveform: note.waveform };
    await ctx.send(content);
  });
}

/** Mengembalikan false kalau jawaban tidak bisa (atau tidak cocok) dibacakan. */
async function speak(ctx: CommandContext, answer: string, signal: AbortSignal): Promise<boolean> {
  // Kode dan link tidak berguna kalau dibacakan.
  if (/```|https?:\/\//i.test(answer)) return false;
  const full = cleanSpeech(answer);
  const speech = cutSpeech(full);
  if (!speech) return false;
  try {
    await sendVoice(ctx, speech, signal);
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
  limit: true,
  category: 'AI',
  description: 'Tanya ATRIA, dijawab pakai suara dan stiker',
  usage: 'aiv <pertanyaan>',
  permission: 'all',
  async run(ctx) {
    if (!ctx.ai.manager.configured) throw new UserError('AI-nya belum diatur pemilik aku nih (｡•́︿•̀｡)');
    if (!ctx.rawArgs) throw new UserError(`Mau tanya apa? Tulis begini ya: ${ctx.config.prefix}aiv <pertanyaan> (≧▽≦)`);
    await ctx.voiceQueue.run(ctx.sender, async (signal) => {
      await ctx.typing().catch(() => {});
      const quoted = normalizeMessageContent(ctx.message.message)?.extendedTextMessage?.contextInfo?.quotedMessage;
      const reply = await ctx.ai.askVoice({
        name: ctx.message.pushName,
        group: ctx.chat.endsWith('@g.us'),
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

const TEST_SENTENCE = 'Halo, aku Atria. Senang sekali bisa ngobrol sama kamu hari ini.';

/** Kalimat yang sama dengan beberapa sumber suara, supaya pemilik bisa membandingkan dengan telinga. */
export const tesSuara: Command = {
  name: 'tessuara',
  category: 'AI',
  description: 'Bandingkan beberapa sumber suara ATRIA',
  usage: 'tessuara [kalimat]',
  permission: 'owner',
  async run(ctx) {
    const folder = dirname(ctx.config.tts.voice);
    const variants = [
      ['1: suara yang dipakai sekarang', ctx.config.tts.voice],
      ['2: sampel 12 detik', join(folder, 'atria-12s.wav')],
      ['3: sampel asli 23 detik', join(folder, 'atria-full.wav')],
      ['4: rekaman bawaan model (pembanding)', 'contoh-model'],
    ] as const;
    const text = cutSpeech(cleanSpeech(ctx.rawArgs)) || TEST_SENTENCE;
    for (const [label, source] of variants) {
      // Satu antrean per varian, supaya batas waktu antrean tidak habis oleh semuanya.
      await ctx.voiceQueue.run(ctx.sender, async (signal) => {
        await ctx.reply(label);
        try {
          await sendVoice(ctx, text, signal, source);
        } catch (error) {
          ctx.logger.warn({ err: error, source }, 'tes suara gagal');
          await ctx.reply(`${label}: gagal, lihat terminal`);
        }
      });
    }
  },
};
