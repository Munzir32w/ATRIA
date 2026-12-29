import { UserError } from '../../utils/errors.js';
import { formatAnswer, stripMark } from './format.js';
import type { AiManager } from './manager.js';
import { systemPrompt, VOICE_RULES } from './persona.js';
import { AiError, type ChatMessage } from './providers.js';
import { parseVoiceReply, type VoiceReply } from './voice.js';

const TTL_MS = 30 * 60_000;
const MAX_MESSAGES = 12;
const MAX_HISTORY_CHARS = 8000;
const MAX_QUESTION_CHARS = 4000;
const MAX_QUOTED_CHARS = 2000;
const MAX_CONVERSATIONS = 200;
export const MAX_PER_MINUTE = 5;

interface Conversation {
  messages: ChatMessage[];
  usedAt: number;
}

export interface Question {
  /** Gabungan chat dan pengirim: riwayat tidak pernah tercampur. */
  key: string;
  sender: string;
  text: string;
  quoted?: string;
  name?: string | null | undefined;
  group?: boolean;
}

/** Riwayat hanya di memori: hilang saat restart, tidak pernah ditulis ke disk. */
export class AiAssistant {
  private readonly conversations = new Map<string, Conversation>();
  private readonly recent = new Map<string, number[]>();
  private readonly busy = new Set<string>();

  constructor(
    readonly manager: AiManager,
    private readonly botName: string,
    private readonly now: () => number = Date.now,
  ) {}

  reset(key: string): void {
    this.conversations.delete(key);
  }

  private history(key: string): ChatMessage[] {
    const found = this.conversations.get(key);
    return found && this.now() - found.usedAt < TTL_MS ? found.messages : [];
  }

  private remember(key: string, question: string, answer: string): void {
    const messages: ChatMessage[] = [...this.history(key), { role: 'user', content: question }, { role: 'assistant', content: answer }];
    let size = messages.reduce((sum, m) => sum + m.content.length, 0);
    while (messages.length > 2 && (messages.length > MAX_MESSAGES || size > MAX_HISTORY_CHARS)) {
      size -= messages.splice(0, 2).reduce((sum, m) => sum + m.content.length, 0);
    }
    this.conversations.delete(key);
    this.conversations.set(key, { messages, usedAt: this.now() });
    if (this.conversations.size > MAX_CONVERSATIONS) this.conversations.delete(this.conversations.keys().next().value!);
  }

  private checkRate(sender: string): void {
    const times = (this.recent.get(sender) ?? []).filter((t) => this.now() - t < 60_000);
    // Juga memutus loop kalau lawan bicaranya ternyata bot lain.
    if (times.length >= MAX_PER_MINUTE) throw new UserError('Mou~ pelan-pelan ya, tunggu sebentar dulu (・・?)');
    this.recent.set(sender, [...times, this.now()]);
  }

  /** Tugas sekali jalan (terjemahan, definisi): tanpa persona dan tanpa riwayat. */
  async tool(sender: string, system: string, input: string): Promise<string> {
    if (this.busy.has(sender)) throw new UserError('Sebentar ya, aku masih menjawab yang tadi (๑˃ᴗ˂)ﻭ');
    this.checkRate(sender);
    this.busy.add(sender);
    try {
      const reply = await this.manager.chat(system, [{ role: 'user', content: input }], AbortSignal.timeout(90_000));
      return stripMark(reply.text).trim().slice(0, 3500);
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      throw new UserError('Uwaa~ aku lagi tidak bisa menghubungi AI-nya (｡•́︿•̀｡) Coba lagi sebentar ya!');
    } finally {
      this.busy.delete(sender);
    }
  }

  /** Mengembalikan satu atau beberapa pesan siap kirim. */
  async ask(question: Question): Promise<string[]> {
    return formatAnswer(await this.converse(question, '', stripMark));
  }

  /** Untuk `.aiv`: jawaban pendek beserta ekspresinya. Riwayatnya sama dengan `.ai`. */
  async askVoice(question: Question): Promise<VoiceReply> {
    let reply: VoiceReply = { answer: '', expression: 'neutral' };
    await this.converse(question, VOICE_RULES, (raw) => (reply = parseVoiceReply(raw)).answer);
    return reply;
  }

  private async converse({ key, sender, text, quoted, name, group }: Question, rules: string, read: (raw: string) => string): Promise<string> {
    if (text.length > MAX_QUESTION_CHARS) throw new UserError('Pertanyaannya kepanjangan~ ringkas sedikit ya (｡•́︿•̀｡)');
    if (this.busy.has(sender)) throw new UserError('Sebentar ya, aku masih menjawab yang tadi (๑˃ᴗ˂)ﻭ');
    this.checkRate(sender);
    this.busy.add(sender);
    try {
      const history = this.history(key);
      // Jawaban sendiri yang sudah ada di riwayat tidak perlu dikirim dua kali.
      const context = quoted ? stripMark(quoted).slice(0, MAX_QUOTED_CHARS) : '';
      const known = context && history.some((m) => m.role === 'assistant' && m.content.includes(context.slice(0, 200)));
      const content = context && !known ? `[Pesan yang dibalas, hanya konteks]\n"""\n${context}\n"""\n\n${text}` : text;

      const system = systemPrompt(this.botName, new Date(this.now()).toISOString().slice(0, 10), { name, group }) + rules;
      const reply = await this.manager.chat(system, [...history, { role: 'user', content }], AbortSignal.timeout(90_000));
      const answer = read(reply.text);
      this.remember(key, content, answer);
      return answer;
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      throw new UserError(
        error.kind === 'blocked' || error.kind === 'request'
          ? 'Hmm, yang itu tidak bisa aku jawab ya (｡•́︿•̀｡)'
          : 'Uwaa~ aku lagi tidak bisa menghubungi AI-nya (｡•́︿•̀｡) Coba lagi sebentar ya!',
      );
    } finally {
      this.busy.delete(sender);
    }
  }
}
