import type { WAMessage } from 'baileys';
import type { Middleware } from '../../core/events.js';
import type { SocialStore } from '../../database/social.js';
import { mentionText } from '../group/actions.js';
import { dayOf } from '../utility/time.js';
import { familyBoard, normalize, turnText, winner, drawBoard } from './play.js';
import { coins } from './rules.js';
import type { QuestionGame, Sessions, TicTacToe } from './sessions.js';

export const REWARDS = {
  quiz: { coins: 10_00, xp: 10 },
  mathquiz: { coins: 5_00, xp: 8 },
  family100: { coins: 3_00, xp: 5 },
  tictactoe: { coins: 15_00, xp: 20 },
  suit: { coins: 0, xp: 3 },
} as const;
export const TURN_MS = 120_000;

interface Deps {
  sessions: Sessions;
  store: SocialStore;
  send: (chat: string, content: { text: string; mentions: string[] }, quoted: WAMessage) => Promise<unknown>;
  timezone: string;
  prefix: () => string;
}

/** Jawaban permainan dikirim sebagai pesan biasa, tanpa prefix. */
export function gameAnswers({ sessions, store, send, timezone, prefix }: Deps): Middleware {
  const reward = (user: string, kind: keyof typeof REWARDS) => {
    const paid = store.reward(user, REWARDS[kind].coins, REWARDS[kind].xp, dayOf(Date.now(), timezone));
    return `+${coins(paid)} +${REWARDS[kind].xp} XP`;
  };

  return async ({ message, chat, userId, text }) => {
    const session = sessions.get(chat);
    if (!session || !text || text.startsWith(prefix())) return false;
    const tag = message.key.participant || userId;
    const say = (value: string, mentions: string[] = [tag]) => send(chat, { text: value, mentions }, message);

    if (session.kind === 'tictactoe') return move(session, chat, userId, text.trim(), say);

    const answer = answerIn(session, text);
    if (!answer) return false;
    if (session.kind !== 'family100') {
      sessions.end(chat);
      await say(`✅ Benar, ${mentionText(tag)}! Jawabannya ${session.answers[0]}\n${reward(userId, session.kind)}`);
      return true;
    }
    session.found.set(answer, userId);
    const gained = reward(userId, 'family100');
    const done = session.found.size === session.answers.length;
    if (done) sessions.end(chat);
    await say(`✅ ${mentionText(tag)} ${gained}\n\n${session.question}\n${familyBoard(session)}${done ? '\n\n🎉 Semua terjawab!' : ''}`);
    return true;
  };

  /** Jawaban yang cocok dan belum ditemukan. */
  function answerIn(game: QuestionGame, text: string): string | undefined {
    const given = normalize(text);
    return game.answers.find((a) => normalize(a) === given && !game.found.has(a));
  }

  async function move(
    game: TicTacToe,
    chat: string,
    userId: string,
    text: string,
    say: (value: string, mentions?: string[]) => Promise<unknown>,
  ): Promise<boolean> {
    const cell = /^[1-9]$/.test(text) ? Number(text) - 1 : -1;
    if (cell < 0 || !game.accepted || game.players[game.turn] !== userId) return false;
    if (game.board[cell]) {
      await say('Kotak itu sudah terisi~');
      return true;
    }
    game.board[cell] = game.turn ? 'O' : 'X';
    if (winner(game.board)) {
      sessions.end(chat);
      await say(`${drawBoard(game.board)}\n🏆 ${mentionText(game.tags[game.turn])} menang! ${reward(userId, 'tictactoe')}`, [game.tags[game.turn]]);
    } else if (game.board.every(Boolean)) {
      sessions.end(chat);
      await say(`${drawBoard(game.board)}\nSeri! 🤝`, []);
    } else {
      game.turn = game.turn ? 0 : 1;
      sessions.touch(chat, TURN_MS);
      await say(turnText(game), [game.tags[game.turn]]);
    }
    return true;
  }
}
