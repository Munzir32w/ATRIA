import { mentionText } from '../../services/group/actions.js';
import { coins } from '../../services/game/rules.js';
import { recordActivity, userLevel, XP_PER_LEVEL } from '../../services/social/index.js';
import { dayOf, yesterdayOf } from '../../services/utility/time.js';
import type { Command, CommandContext } from '../../types/index.js';
import { UserError } from '../../utils/errors.js';
import { displayName } from '../game/index.js';
import { oneTarget, targets } from '../shared.js';

const DAILY = { coins: 50_00, perStreak: 5_00, maxStreak: 7, xp: 20 };
const BADGES: [number, string][] = [[7, '🥉 Rajin Seminggu'], [30, '🥈 Setia Sebulan'], [100, '🥇 Legenda ATRIA']];
const PAGE = 10;

type Definition = Pick<Command, 'name' | 'aliases' | 'description' | 'usage' | 'run'>;
/** Aktivitas dicatat lebih dulu, supaya streak dan profil sudah terisi saat ditampilkan. */
const social = (command: Definition): Command => ({
  ...command,
  category: 'SOCIAL',
  permission: 'all',
  async run(ctx) {
    if (ctx.message.pushName) ctx.db.game.setName(ctx.sender, displayName(ctx.message.pushName));
    recordActivity(ctx.db.social, ctx.sender, ctx.config.timezone);
    await command.run(ctx);
  },
});

/** Streak hangus kalau kemarin tidak aktif. */
function currentStreak(ctx: CommandContext, activeDay: string | null, streak: number): number {
  const zone = ctx.config.timezone;
  return activeDay === dayOf(Date.now(), zone) || activeDay === yesterdayOf(Date.now(), zone) ? streak : 0;
}

export const socialCommands: Command[] = [
  social({
    name: 'profile',
    description: 'Profil kamu atau orang lain',
    usage: 'profile [@user]',
    async run(ctx) {
      const [target] = targets(ctx);
      const id = target ? await ctx.features.userId(target) : ctx.sender;
      const store = ctx.db.social;
      const p = store.profile(id);
      const badges = store.badges(id);
      await ctx.reply(
        [
          `👤 ${displayName(p.name)}`,
          `Level ${userLevel(p.xp)} · ${p.xp} XP (peringkat ${store.position(id, 'xp')})`,
          `Koin: ${coins(p.balance)} (peringkat ${store.position(id, 'balance')})`,
          `Streak: ${currentStreak(ctx, p.activeDay, p.streak)} hari · Rep: ${p.rep}`,
          `Ikan: ${ctx.db.game.bagTotals(id).count} · Pet: ${ctx.db.game.pets(id).length}`,
          `Lencana: ${badges.join(', ') || '-'}`,
          ...(p.afkSince ? [`💤 Sedang AFK${p.afkReason ? `: ${p.afkReason}` : ''}`] : []),
        ].join('\n'),
      );
    },
  }),
  social({
    name: 'level',
    aliases: ['rank'],
    description: 'Level, XP, dan peringkatmu',
    async run(ctx) {
      const { xp } = ctx.db.social.profile(ctx.sender);
      const done = xp % XP_PER_LEVEL;
      const bar = '▰'.repeat(Math.floor(done / 10)) + '▱'.repeat(10 - Math.floor(done / 10));
      await ctx.reply(
        `⭐ Level ${userLevel(xp)} · ${xp} XP\n${bar} ${done}/${XP_PER_LEVEL}\nPeringkat XP: ${ctx.db.social.position(ctx.sender, 'xp')} · Koin: ${ctx.db.social.position(ctx.sender, 'balance')}`,
      );
    },
  }),
  social({
    name: 'daily',
    description: 'Hadiah harian: koin, XP, dan lencana',
    async run(ctx) {
      const store = ctx.db.social;
      const { streak } = store.profile(ctx.sender);
      const amount = DAILY.coins + Math.min(streak, DAILY.maxStreak) * DAILY.perStreak;
      if (!store.claimDaily(ctx.sender, dayOf(Date.now(), ctx.config.timezone), amount, DAILY.xp)) {
        throw new UserError('Hadiah hari ini sudah diambil. Balik lagi besok yaa~');
      }
      const earned = BADGES.filter(([days, badge]) => streak >= days && store.addBadge(ctx.sender, badge, Date.now())).map(([, badge]) => badge);
      await ctx.reply(
        [`🎁 +${coins(amount)} +${DAILY.xp} XP`, `Streak: ${streak} hari`, ...(earned.length ? [`Lencana baru: ${earned.join(', ')}`] : [])].join('\n'),
      );
    },
  }),
  social({
    name: 'streak',
    description: 'Hari aktif berturut-turut',
    async run(ctx) {
      const { streak } = ctx.db.social.profile(ctx.sender);
      const next = BADGES.find(([days]) => days > streak);
      await ctx.reply(`🔥 Streak kamu ${streak} hari${next ? `\n${next[0] - streak} hari lagi menuju ${next[1]}` : ''}`);
    },
  }),
  social({
    name: 'rep',
    description: 'Beri reputasi (sekali per hari)',
    usage: 'rep @user',
    async run(ctx) {
      const target = oneTarget(ctx, 'rep @user');
      const id = await ctx.features.userId(target);
      if (id === ctx.sender) throw new UserError('Tidak bisa memberi rep ke diri sendiri~');
      if (!ctx.db.social.giveRep(ctx.sender, id, dayOf(Date.now(), ctx.config.timezone))) {
        throw new UserError('Kamu sudah memberi rep hari ini. Besok lagi yaa~');
      }
      await ctx.send({ text: `👍 +1 rep untuk ${mentionText(target)} (total ${ctx.db.social.profile(id).rep})`, mentions: [target] });
    },
  }),
  social({
    name: 'afk',
    description: 'Tandai sedang tidak aktif',
    usage: 'afk [alasan]',
    async run(ctx) {
      const reason = ctx.rawArgs.replace(/\s+/g, ' ').slice(0, 100);
      ctx.db.social.setAfk(ctx.sender, reason, Date.now());
      await ctx.reply(`💤 Kamu AFK sekarang${reason ? `: ${reason}` : ''}. Kirim pesan apa saja untuk kembali.`);
    },
  }),
  social({
    name: 'top',
    aliases: ['leaderboard'],
    description: 'Peringkat koin atau XP',
    usage: 'top [koin|xp] [halaman]',
    async run(ctx) {
      const by = ctx.args.some((a) => a.toLowerCase() === 'xp') ? 'xp' : 'balance';
      const wanted = Number(ctx.args.find((a) => /^\d{1,6}$/.test(a))) || 1;
      const pages = Math.max(1, Math.ceil(ctx.db.social.rankedCount(by) / PAGE));
      const page = Math.min(Math.max(1, wanted), pages);
      const rows = ctx.db.social
        .ranking(by, PAGE, (page - 1) * PAGE)
        .map((r, i) => `${(page - 1) * PAGE + i + 1}. ${displayName(r.name)} — ${by === 'xp' ? `${r.value} XP` : coins(r.value)}`);
      if (!rows.length) {
        await ctx.reply(`Belum ada yang punya ${by === 'xp' ? 'XP' : 'koin'}. Jadi yang pertama yuk~`);
        return;
      }
      const footer = pages > 1 ? `\nHalaman ${page}/${pages}` : '';
      await ctx.reply(`🏆 ${by === 'xp' ? 'XP' : 'Koin'} terbanyak\n${rows.join('\n')}${footer}`);
    },
  }),
];
