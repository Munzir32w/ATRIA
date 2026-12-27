import { mentionText } from '../../services/group/actions.js';
import { REWARDS, TURN_MS } from '../../services/game/answers.js';
import {
  bank, compatibility, familyBoard, mathQuestion, pick, SUIT, suitResult, turnText,
} from '../../services/game/play.js';
import type { QuestionGame } from '../../services/game/sessions.js';
import { dayOf } from '../../services/utility/time.js';
import type { Command, CommandContext } from '../../types/index.js';
import { UserError } from '../../utils/errors.js';
import { oneTarget, targets } from '../shared.js';

const ANSWER_MS = { quiz: 60_000, mathquiz: 45_000, family100: 120_000 };

type Definition = Pick<Command, 'name' | 'aliases' | 'description' | 'usage' | 'run' | 'groupOnly'>;
const game = (command: Definition): Command => ({ category: 'GAME', permission: 'all', ...command });

const tagOf = (ctx: CommandContext) => ctx.message.key.participant || ctx.sender;

const randomText = (name: string, emoji: string, description: string): Command =>
  game({
    name,
    description,
    async run(ctx) {
      await ctx.reply(`${emoji} ${pick(await bank(ctx.features.bankDir, name, 'texts'))}`);
    },
  });

function question(kind: QuestionGame['kind'], name: string, description: string, aliases?: string[]): Command {
  return game({
    name,
    ...(aliases && { aliases }),
    description,
    usage: `${name} [nyerah]`,
    async run(ctx) {
      const { sessions, bankDir } = ctx.features;
      const current = sessions.get(ctx.chat);
      if (ctx.args[0]?.toLowerCase() === 'nyerah') {
        if (current?.kind !== kind) throw new UserError('Tidak ada soal yang sedang berjalan~');
        sessions.end(ctx.chat);
        await ctx.reply(`Jawabannya: ${current.answers.join(', ')}`);
        return;
      }
      const item = kind === 'mathquiz' ? mathQuestion() : pick(await bank(bankDir, name, 'questions'));
      const session: QuestionGame = { kind, question: item.q, answers: item.a, found: new Map() };
      sessions.start(ctx.chat, session, ANSWER_MS[kind]);
      const board = kind === 'family100' ? `\n\n${familyBoard(session)}` : '';
      await ctx.reply(`❓ ${item.q}${board}\n\nKetik jawabannya langsung (${ANSWER_MS[kind] / 1000} detik)`);
    },
  });
}

export const playCommands: Command[] = [
  randomText('truth', '🤔', 'Pertanyaan truth'),
  randomText('dare', '🔥', 'Tantangan dare'),
  randomText('fact', '💡', 'Fakta menarik'),
  randomText('quote', '🌸', 'Kutipan acak'),
  randomText('joke', '😂', 'Humor acak'),
  randomText('motivation', '💪', 'Kata-kata motivasi'),
  question('quiz', 'quiz', 'Kuis pengetahuan umum'),
  question('mathquiz', 'mathquiz', 'Kuis matematika', ['math']),
  question('family100', 'family100', 'Family 100'),
  game({
    name: 'suit',
    description: 'Batu gunting kertas lawan aku',
    usage: 'suit batu|gunting|kertas',
    async run(ctx) {
      const choice = SUIT.find((s) => s === ctx.args[0]?.toLowerCase());
      if (!choice) throw new UserError(`Pakai: ${ctx.config.prefix}suit batu, gunting, atau kertas`);
      const mine = pick(SUIT);
      const result = suitResult(choice, mine);
      if (result === 'menang') ctx.db.social.reward(ctx.sender, 0, REWARDS.suit.xp, dayOf(Date.now(), ctx.config.timezone));
      const extra = result === 'menang' ? ` +${REWARDS.suit.xp} XP` : '';
      await ctx.reply(`Kamu: ${choice}\nAku: ${mine}\nKamu ${result}!${extra}`);
    },
  }),
  game({
    name: 'ship',
    description: 'Kecocokan dua orang (hiburan)',
    usage: 'ship @a @b',
    async run(ctx) {
      const found = targets(ctx);
      if (!found.length) throw new UserError(`Tag satu atau dua orang: ${ctx.config.prefix}ship @a @b`);
      const [first, second] = found.length > 1 ? [found[0]!, found[1]!] : [tagOf(ctx), found[0]!];
      const ids = await Promise.all([ctx.features.userId(first), ctx.features.userId(second)]);
      const score = compatibility(ids[0]!, ids[1]!);
      const hearts = Math.round(score / 20);
      const bar = '💗'.repeat(hearts) + '🤍'.repeat(5 - hearts);
      await ctx.send({ text: `${mentionText(first)} × ${mentionText(second)}\n${bar} ${score}%`, mentions: [first, second] });
    },
  }),
  game({
    name: 'tictactoe',
    aliases: ['ttt'],
    description: 'Tic-tac-toe dua pemain',
    usage: 'tictactoe @lawan | terima | batal',
    groupOnly: true,
    async run(ctx) {
      const { sessions } = ctx.features;
      const current = sessions.get(ctx.chat);
      const action = ctx.args[0]?.toLowerCase();
      if (action === 'terima' || action === 'batal') {
        if (current?.kind !== 'tictactoe') throw new UserError('Tidak ada tantangan di sini~');
        const index = current.players.indexOf(ctx.sender);
        if (action === 'batal') {
          if (index < 0 && !ctx.isOwner) throw new UserError('Cuma pemainnya yang bisa membatalkan~');
          sessions.end(ctx.chat);
          await ctx.reply('Tic-tac-toe dibatalkan');
          return;
        }
        if (index !== 1 || current.accepted) throw new UserError('Cuma yang ditantang yang bisa menerima~');
        current.accepted = true;
        sessions.touch(ctx.chat, TURN_MS);
        await ctx.send({ text: turnText(current), mentions: [current.tags[0]] });
        return;
      }
      const target = oneTarget(ctx, 'tictactoe @lawan');
      const opponent = await ctx.features.userId(target);
      if (opponent === ctx.sender) throw new UserError('Tidak bisa lawan diri sendiri~');
      sessions.start(
        ctx.chat,
        { kind: 'tictactoe', players: [ctx.sender, opponent], tags: [tagOf(ctx), target], board: Array(9).fill(null), turn: 0, accepted: false },
        TURN_MS,
      );
      await ctx.send({
        text: `${mentionText(target)}, kamu ditantang tic-tac-toe! Balas ${ctx.config.prefix}tictactoe terima`,
        mentions: [target],
      });
    },
  }),
];
