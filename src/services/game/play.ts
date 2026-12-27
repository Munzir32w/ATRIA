import { createHash, randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { mentionText } from '../group/actions.js';
import type { QuestionGame, Session, TicTacToe } from './sessions.js';

export const pick = <T>(list: readonly T[]): T => list[randomInt(list.length)]!;

const TEXTS = z.array(z.string().min(1)).min(1);
const QUESTIONS = z.array(z.object({ q: z.string().min(1), a: z.array(z.string().min(1)).min(1) })).min(1);

/** Bank soal dibaca setiap dipakai, jadi bisa diedit tanpa restart. */
export async function bank<T extends 'texts' | 'questions'>(dir: string, name: string, kind: T) {
  const raw: unknown = JSON.parse(await readFile(join(dir, `${name}.json`), 'utf8'));
  return (kind === 'texts' ? TEXTS : QUESTIONS).parse(raw) as T extends 'texts' ? string[] : { q: string; a: string[] }[];
}

export const normalize = (text: string) =>
  text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();

export function mathQuestion(): { q: string; a: string[] } {
  const op = pick(['+', '-', '×'] as const);
  const a = op === '×' ? randomInt(2, 13) : randomInt(10, 100);
  const b = op === '×' ? randomInt(2, 13) : randomInt(10, 100);
  const result = op === '+' ? a + b : op === '-' ? a - b : a * b;
  return { q: `${a} ${op} ${b} = ?`, a: [String(result)] };
}

export const SUIT = ['batu', 'gunting', 'kertas'] as const;
const BEATS: Record<(typeof SUIT)[number], (typeof SUIT)[number]> = { batu: 'gunting', gunting: 'kertas', kertas: 'batu' };
export const suitResult = (player: (typeof SUIT)[number], bot: (typeof SUIT)[number]) =>
  player === bot ? 'seri' : BEATS[player] === bot ? 'menang' : 'kalah';

/** Sama untuk pasangan yang sama, urutan tidak berpengaruh. */
export function compatibility(a: string, b: string): number {
  return createHash('sha256').update([a, b].sort().join('|')).digest().readUInt16BE(0) % 101;
}

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]] as const;
export const winner = (board: TicTacToe['board']) =>
  LINES.find(([a, b, c]) => board[a] && board[a] === board[b] && board[a] === board[c]) ? true : false;

export function drawBoard(board: TicTacToe['board']): string {
  const cell = (i: number) => (board[i] === 'X' ? '❌' : board[i] === 'O' ? '⭕' : `${i + 1}️⃣`);
  return [0, 3, 6].map((i) => cell(i) + cell(i + 1) + cell(i + 2)).join('\n');
}

export const turnText = (game: TicTacToe) =>
  `${drawBoard(game.board)}\nGiliran ${mentionText(game.tags[game.turn])} (${game.turn ? '⭕' : '❌'}), kirim angka 1-9`;

export function familyBoard(game: QuestionGame): string {
  return game.answers.map((a, i) => `${i + 1}. ${game.found.has(a) ? `${a} ✅` : '______'}`).join('\n');
}

export function expiredText(session: Session): string {
  if (session.kind === 'tictactoe') return session.accepted ? '⌛ Waktu habis, tic-tac-toe dibatalkan' : '⌛ Tantangan tidak dijawab';
  if (session.kind === 'family100') {
    return `⌛ Waktu habis! Jawabannya:\n${session.answers.map((a, i) => `${i + 1}. ${a}`).join('\n')}`;
  }
  return `⌛ Waktu habis! Jawabannya: ${session.answers[0]}`;
}
