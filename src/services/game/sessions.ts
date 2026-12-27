import { UserError } from '../../utils/errors.js';

export interface QuestionGame {
  kind: 'quiz' | 'mathquiz' | 'family100';
  question: string;
  answers: string[];
  found: Map<string, string>; // jawaban -> pengguna
}
export interface TicTacToe {
  kind: 'tictactoe';
  /** [X, O] */
  players: [string, string];
  /** ID untuk mention, urutan sama dengan `players`. */
  tags: [string, string];
  board: ('X' | 'O' | null)[];
  turn: 0 | 1;
  accepted: boolean;
}
export type Session = QuestionGame | TicTacToe;

interface Entry {
  session: Session;
  timer: NodeJS.Timeout;
}

/** Satu permainan per chat. Hanya di memori: selesai atau hilang saat restart. */
export class Sessions {
  private readonly map = new Map<string, Entry>();

  constructor(private readonly onExpire: (chat: string, session: Session) => void) {}

  start(chat: string, session: Session, ms: number): void {
    if (this.map.has(chat)) throw new UserError('Masih ada permainan di chat ini. Selesaikan dulu yaa~');
    this.map.set(chat, { session, timer: this.timer(chat, ms) });
  }
  get(chat: string): Session | undefined {
    return this.map.get(chat)?.session;
  }
  /** Perpanjang waktu, misalnya setelah satu giliran. */
  touch(chat: string, ms: number): void {
    const entry = this.map.get(chat);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = this.timer(chat, ms);
  }
  end(chat: string): void {
    clearTimeout(this.map.get(chat)?.timer);
    this.map.delete(chat);
  }
  shutdown(): void {
    for (const chat of this.map.keys()) this.end(chat);
  }

  private timer(chat: string, ms: number): NodeJS.Timeout {
    return setTimeout(() => {
      const entry = this.map.get(chat);
      this.map.delete(chat);
      if (entry) this.onExpire(chat, entry.session);
    }, ms).unref();
  }
}
