import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

export interface Profile {
  id: string;
  name: string;
  balance: number;
  xp: number;
  streak: number;
  activeDay: string | null;
  dailyDay: string | null;
  rep: number;
  afkReason: string | null;
  afkSince: number | null;
}

export interface Waifu {
  charId: number;
  kind: 'waifu' | 'husbu';
  name: string;
  series: string;
  url: string;
}

export interface Reminder {
  id: number;
  chat: string;
  player: string;
  at: number;
  text: string;
}

const PROFILE = `id, name, balance, xp, streak, active_day AS activeDay, daily_day AS dailyDay, rep,
  afk_reason AS afkReason, afk_since AS afkSince`;
const XP_GAP_MS = 60_000;
/** Koin dari permainan dibatasi per hari (dalam 1/100 koin), supaya tidak bisa diperah. */
const GAME_COINS_PER_DAY = 200_00;

/** XP, streak, hadiah harian, reputasi, AFK, lencana, dan pengingat. Satu dompet: tabel `players`. */
export class SocialStore {
  constructor(private readonly db: DatabaseSync) {}

  private run(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).run(...values);
  }
  profile(id: string): Profile {
    this.run('INSERT OR IGNORE INTO players (id) VALUES (?)', id);
    return this.db.prepare(`SELECT ${PROFILE} FROM players WHERE id = ?`).get(id) as unknown as Profile;
  }

  tier(id: string): 'vip' | 'vvip' | null {
    const row = this.db.prepare('SELECT tier FROM players WHERE id = ?').get(id) as { tier: 'vip' | 'vvip' | null } | undefined;
    return row?.tier ?? null;
  }
  setTier(id: string, tier: 'vip' | 'vvip' | null): void {
    this.profile(id);
    this.run('UPDATE players SET tier = ? WHERE id = ?', tier, id);
  }
  limitUsed(id: string, day: string): number {
    const row = this.db.prepare('SELECT limit_used AS used FROM players WHERE id = ? AND limit_day = ?').get(id, day);
    return (row as { used: number } | undefined)?.used ?? 0;
  }
  /** Pakai satu limit; false kalau jatah hari itu habis. Satu pernyataan, jadi aman saat bersamaan. */
  takeLimit(id: string, day: string, max: number): boolean {
    this.profile(id);
    return !!this.run(
      `UPDATE players SET limit_used = CASE WHEN limit_day IS ? THEN limit_used + 1 ELSE 1 END, limit_day = ?
       WHERE id = ? AND (limit_day IS NOT ? OR limit_used < ?)`,
      day, day, id, day, max,
    ).changes;
  }
  refundLimit(id: string, day: string): void {
    this.run('UPDATE players SET limit_used = MAX(0, limit_used - 1) WHERE id = ? AND limit_day = ?', id, day);
  }

  /** false kalau sudah punya karakter itu. */
  addWaifu(player: string, w: Waifu, time: number): boolean {
    return !!this.run(
      'INSERT OR IGNORE INTO waifus (player, char_id, kind, name, series, url, claimed_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      player, w.charId, w.kind, w.name, w.series, w.url, time,
    ).changes;
  }
  waifus(player: string, kind: Waifu['kind']): Waifu[] {
    return this.db
      .prepare('SELECT char_id AS charId, kind, name, series, url FROM waifus WHERE player = ? AND kind = ? ORDER BY claimed_at, char_id')
      .all(player, kind) as unknown as Waifu[];
  }

  /** Dipanggil setiap command berhasil. Streak dihitung per hari, XP paling cepat tiap menit. */
  activity(id: string, day: string, yesterday: string, time: number): void {
    const { activeDay, streak } = this.profile(id);
    if (activeDay !== day) {
      this.run('UPDATE players SET streak = ?, active_day = ? WHERE id = ?', activeDay === yesterday ? streak + 1 : 1, day, id);
    }
    this.run('UPDATE players SET xp = xp + 5, last_xp = ? WHERE id = ? AND ? - last_xp >= ?', time, id, time, XP_GAP_MS);
  }

  /** false kalau hadiah hari itu sudah diambil. */
  claimDaily(id: string, day: string, cents: number, xp: number): boolean {
    this.profile(id);
    return !!this.run(
      'UPDATE players SET balance = balance + ?, xp = xp + ?, daily_day = ? WHERE id = ? AND daily_day IS NOT ?',
      cents, xp, day, id, day,
    ).changes;
  }

  /** Hadiah permainan; mengembalikan koin yang benar-benar diberikan. */
  reward(id: string, cents: number, xp: number, day: string): number {
    this.profile(id);
    const row = this.db.prepare('SELECT game_day AS day, game_coins AS coins FROM players WHERE id = ?').get(id) as {
      day: string | null;
      coins: number;
    };
    const earned = row.day === day ? row.coins : 0;
    const paid = Math.max(0, Math.min(cents, GAME_COINS_PER_DAY - earned));
    this.run(
      'UPDATE players SET balance = balance + ?, xp = xp + ?, game_day = ?, game_coins = ? WHERE id = ?',
      paid, xp, day, earned + paid, id,
    );
    return paid;
  }

  /** false kalau pemberi sudah memakai rep hari itu. */
  giveRep(giver: string, receiver: string, day: string): boolean {
    this.profile(receiver);
    if (!this.run('INSERT OR IGNORE INTO rep_log (giver, day, receiver) VALUES (?, ?, ?)', giver, day, receiver).changes) return false;
    this.run('UPDATE players SET rep = rep + 1 WHERE id = ?', receiver);
    return true;
  }

  setAfk(id: string, reason: string | null, since: number | null): void {
    this.profile(id);
    this.run('UPDATE players SET afk_reason = ?, afk_since = ? WHERE id = ?', reason, since, id);
  }
  /** Tanpa membuat baris baru: dipanggil untuk setiap pesan. */
  afk(id: string): { reason: string; since: number } | undefined {
    const row = this.db.prepare('SELECT afk_reason AS reason, afk_since AS since FROM players WHERE id = ? AND afk_since IS NOT NULL').get(id);
    return row as { reason: string; since: number } | undefined;
  }

  addBadge(id: string, item: string, time: number): boolean {
    return !!this.run('INSERT OR IGNORE INTO user_items (player, item, earned_at) VALUES (?, ?, ?)', id, item, time).changes;
  }
  badges(id: string): string[] {
    const rows = this.db.prepare('SELECT item FROM user_items WHERE player = ? ORDER BY earned_at, item').all(id);
    return (rows as { item: string }[]).map((r) => r.item);
  }

  ranking(by: 'balance' | 'xp', limit: number, offset: number): { name: string; value: number }[] {
    const column = by === 'xp' ? 'xp' : 'balance';
    return this.db
      .prepare(`SELECT name, ${column} AS value FROM players WHERE ${column} > 0 ORDER BY ${column} DESC, id LIMIT ? OFFSET ?`)
      .all(limit, offset) as unknown as { name: string; value: number }[];
  }
  rankedCount(by: 'balance' | 'xp'): number {
    const column = by === 'xp' ? 'xp' : 'balance';
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM players WHERE ${column} > 0`).get() as { n: number }).n;
  }
  position(id: string, by: 'balance' | 'xp'): number {
    const column = by === 'xp' ? 'xp' : 'balance';
    const value = this.profile(id)[column];
    return (this.db.prepare(`SELECT COUNT(*) + 1 AS n FROM players WHERE ${column} > ?`).get(value) as { n: number }).n;
  }

  addReminder(chat: string, player: string, at: number, text: string): number {
    return Number(this.run('INSERT INTO reminders (chat, player, at, text) VALUES (?, ?, ?, ?)', chat, player, at, text).lastInsertRowid);
  }
  reminders(player: string): Reminder[] {
    return this.db.prepare('SELECT id, chat, player, at, text FROM reminders WHERE player = ? ORDER BY at').all(player) as unknown as Reminder[];
  }
  dueReminders(time: number): Reminder[] {
    return this.db.prepare('SELECT id, chat, player, at, text FROM reminders WHERE at <= ? ORDER BY at LIMIT 20').all(time) as unknown as Reminder[];
  }
  deleteReminder(id: number, player: string): boolean {
    return !!this.run('DELETE FROM reminders WHERE id = ? AND player = ?', id, player).changes;
  }
}
