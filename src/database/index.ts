import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { GameStore } from './game.js';
import { GroupStore } from './group.js';
import { SocialStore } from './social.js';

export interface PackRow {
  id: string;
  title: string;
  author: string;
  kind: 'static' | 'animated';
  expression: string;
  status: 'active' | 'disabled';
  createdAt: number;
}

export interface StickerRow {
  id: number;
  packId: string;
  expression: string;
  file: string;
  sourceHash: string;
  sha256: string;
  bytes: number;
  status: 'ok' | 'missing' | 'broken';
  createdAt: number;
}

const STICKER_COLUMNS = `id, pack_id AS packId, expression, file, source_hash AS sourceHash, sha256, bytes, status, created_at AS createdAt`;
const PACK_COLUMNS = `id, title, author, kind, expression, status, created_at AS createdAt`;

/**
 * Satu entri per versi skema (`PRAGMA user_version`). Entri lama tidak boleh diubah; tambah di akhir.
 * Entri pertama memakai IF NOT EXISTS karena database sebelum 1.4.0 belum bernomor versi.
 */
const MIGRATIONS = [
  `
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS commands (name TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, commands INTEGER NOT NULL, last_seen INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS usage (command TEXT PRIMARY KEY, count INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS sent (id TEXT PRIMARY KEY, created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS sticker_packs (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL, kind TEXT NOT NULL,
    expression TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS stickers (
    id INTEGER PRIMARY KEY, pack_id TEXT NOT NULL REFERENCES sticker_packs(id), expression TEXT NOT NULL,
    file TEXT NOT NULL, source_hash TEXT NOT NULL UNIQUE, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'ok', created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS sticker_history (chat TEXT NOT NULL, sticker_id INTEGER NOT NULL, used_at INTEGER NOT NULL);
  `,
  'CREATE INDEX IF NOT EXISTS sticker_history_chat ON sticker_history (chat);',
  `
  CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
    active_pet INTEGER, free_gacha_used INTEGER NOT NULL DEFAULT 0,
    last_fish INTEGER NOT NULL DEFAULT 0, last_gacha INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS catches (
    id INTEGER PRIMARY KEY AUTOINCREMENT, player TEXT NOT NULL, no INTEGER NOT NULL, name TEXT NOT NULL, rarity TEXT, habitat TEXT,
    size REAL, weight REAL, price INTEGER NOT NULL DEFAULT 0, url TEXT NOT NULL,
    locked INTEGER NOT NULL DEFAULT 0, sold_at INTEGER, created_at INTEGER NOT NULL, UNIQUE (player, no));
  CREATE TABLE IF NOT EXISTS player_pets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, player TEXT NOT NULL, no INTEGER NOT NULL, species TEXT NOT NULL, category TEXT,
    nickname TEXT, xp INTEGER NOT NULL DEFAULT 0, last_fed INTEGER NOT NULL DEFAULT 0,
    url TEXT NOT NULL, released_at INTEGER, created_at INTEGER NOT NULL, UNIQUE (player, no));
  CREATE INDEX IF NOT EXISTS catches_player ON catches (player, sold_at);
  CREATE INDEX IF NOT EXISTS pets_player ON player_pets (player, released_at);
  `,
  `
  CREATE TABLE group_settings (
    chat TEXT PRIMARY KEY, welcome INTEGER NOT NULL DEFAULT 0, welcome_text TEXT, goodbye INTEGER NOT NULL DEFAULT 0,
    goodbye_text TEXT, antilink TEXT NOT NULL DEFAULT 'off', antispam INTEGER NOT NULL DEFAULT 0,
    spam_max INTEGER NOT NULL DEFAULT 6, spam_seconds INTEGER NOT NULL DEFAULT 5);
  CREATE TABLE group_domains (chat TEXT NOT NULL, domain TEXT NOT NULL, PRIMARY KEY (chat, domain));
  ALTER TABLE players ADD COLUMN xp INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE players ADD COLUMN last_xp INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE players ADD COLUMN streak INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE players ADD COLUMN active_day TEXT;
  ALTER TABLE players ADD COLUMN daily_day TEXT;
  ALTER TABLE players ADD COLUMN rep INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE players ADD COLUMN afk_reason TEXT;
  ALTER TABLE players ADD COLUMN afk_since INTEGER;
  ALTER TABLE players ADD COLUMN game_day TEXT;
  ALTER TABLE players ADD COLUMN game_coins INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE user_items (player TEXT NOT NULL, item TEXT NOT NULL, earned_at INTEGER NOT NULL, PRIMARY KEY (player, item));
  CREATE TABLE rep_log (giver TEXT NOT NULL, day TEXT NOT NULL, receiver TEXT NOT NULL, PRIMARY KEY (giver, day));
  CREATE TABLE reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, player TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL);
  CREATE INDEX reminders_at ON reminders (at);
  CREATE INDEX players_xp ON players (xp);
  CREATE INDEX players_balance ON players (balance);
  `,
  `
  ALTER TABLE players ADD COLUMN tier TEXT;
  ALTER TABLE players ADD COLUMN limit_day TEXT;
  ALTER TABLE players ADD COLUMN limit_used INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE group_settings ADD COLUMN bot_off INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE waifus (
    player TEXT NOT NULL, char_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, series TEXT NOT NULL,
    url TEXT NOT NULL, claimed_at INTEGER NOT NULL, PRIMARY KEY (player, char_id));
  CREATE INDEX waifus_list ON waifus (player, kind, claimed_at);
  `,
];

function migrate(db: DatabaseSync, path: string): void {
  const from = Number(db.prepare('PRAGMA user_version').get()!.user_version);
  if (from >= MIGRATIONS.length) return;
  const hasData = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table'").get();
  const backup = `${path}.v${from}.bak`;
  // Salinan sebelum skema diubah. Kalau sudah ada (migrasi pernah gagal), yang lama dipertahankan.
  if (path !== ':memory:' && hasData && !existsSync(backup)) db.prepare('VACUUM INTO ?').run(backup);
  for (let version = from; version < MIGRATIONS.length; version++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[version]!);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

/** SQLite bawaan Node: tidak perlu kompilasi modul native di Termux. */
export class Database {
  private readonly db: DatabaseSync;
  readonly game: GameStore;
  readonly group: GroupStore;
  readonly social: SocialStore;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL');
    migrate(this.db, path);
    this.game = new GameStore(this.db);
    this.group = new GroupStore(this.db);
    this.social = new SocialStore(this.db);
  }

  /** Baris BOT_NAME, OWNER_NUMBER, atau PREFIX di tabel settings menimpa .env. */
  settings(): Record<string, string> {
    const rows = this.db
      .prepare(`SELECT key, value FROM settings WHERE key IN ('BOT_NAME', 'OWNER_NUMBER', 'PREFIX')`)
      .all() as { key: string; value: string }[];
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  getSetting(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? String(row.value) : undefined;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
  }

  /** Hanya ID pesan (tanpa isi): untuk memastikan yang dibalas benar-benar kiriman bot. */
  markSent(id: string): void {
    this.db.prepare('INSERT OR REPLACE INTO sent (id, created) VALUES (?, ?)').run(id, Date.now());
  }

  wasSent(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM sent WHERE id = ?').get(id);
  }

  pruneSent(maxAgeMs = 14 * 86_400_000): void {
    this.db.prepare('DELETE FROM sent WHERE created < ?').run(Date.now() - maxAgeMs);
  }

  registerCommands(names: string[]): void {
    const insert = this.db.prepare('INSERT OR IGNORE INTO commands (name) VALUES (?)');
    for (const name of names) insert.run(name);
  }

  isEnabled(command: string): boolean {
    const row = this.db.prepare('SELECT enabled FROM commands WHERE name = ?').get(command);
    return row?.enabled !== 0;
  }

  setEnabled(command: string, enabled: boolean): void {
    this.db.prepare('UPDATE commands SET enabled = ? WHERE name = ?').run(enabled ? 1 : 0, command);
  }

  recordUsage(user: string, command: string): void {
    this.db
      .prepare(
        `INSERT INTO users (id, commands, last_seen) VALUES (?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET commands = commands + 1, last_seen = excluded.last_seen`,
      )
      .run(user, Date.now());
    this.db
      .prepare('INSERT INTO usage (command, count) VALUES (?, 1) ON CONFLICT(command) DO UPDATE SET count = count + 1')
      .run(command);
  }

  totals(): { users: number; commands: number } {
    const row = this.db
      .prepare('SELECT COUNT(*) AS users, COALESCE(SUM(commands), 0) AS commands FROM users')
      .get();
    return { users: Number(row?.users ?? 0), commands: Number(row?.commands ?? 0) };
  }

  addPack(pack: Pick<PackRow, 'id' | 'title' | 'author' | 'kind' | 'expression'>): void {
    this.db
      .prepare('INSERT OR IGNORE INTO sticker_packs (id, title, author, kind, expression, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(pack.id, pack.title, pack.author, pack.kind, pack.expression, Date.now());
  }

  packs(): PackRow[] {
    return this.db.prepare(`SELECT ${PACK_COLUMNS} FROM sticker_packs ORDER BY id`).all() as unknown as PackRow[];
  }

  pack(id: string): PackRow | undefined {
    return this.db.prepare(`SELECT ${PACK_COLUMNS} FROM sticker_packs WHERE id = ?`).get(id) as unknown as PackRow | undefined;
  }

  stickers(): StickerRow[] {
    return this.db.prepare(`SELECT ${STICKER_COLUMNS} FROM stickers ORDER BY id`).all() as unknown as StickerRow[];
  }

  /** Stiker utuh dengan ekspresi itu dari semua pack yang tidak dimatikan. */
  usableStickers(expression: string): StickerRow[] {
    return this.db
      .prepare(
        `SELECT ${STICKER_COLUMNS} FROM stickers WHERE expression = ? AND status = 'ok'
         AND pack_id IN (SELECT id FROM sticker_packs WHERE status = 'active') ORDER BY id`,
      )
      .all(expression) as unknown as StickerRow[];
  }

  saveSticker(s: Pick<StickerRow, 'packId' | 'expression' | 'file' | 'sourceHash' | 'sha256' | 'bytes'>): void {
    this.db
      .prepare(
        `INSERT INTO stickers (pack_id, expression, file, source_hash, sha256, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_hash) DO UPDATE SET pack_id = excluded.pack_id, expression = excluded.expression,
           file = excluded.file, sha256 = excluded.sha256, bytes = excluded.bytes, status = 'ok'`,
      )
      .run(s.packId, s.expression, s.file, s.sourceHash, s.sha256, s.bytes, Date.now());
  }

  setStickerStatus(id: number, status: StickerRow['status']): void {
    this.db.prepare('UPDATE stickers SET status = ? WHERE id = ?').run(status, id);
  }

  /** ID stiker yang pernah dipakai di chat ini, terbaru dulu, tanpa kembar. */
  recentStickers(chat: string): number[] {
    const rows = this.db
      .prepare('SELECT sticker_id AS id FROM sticker_history WHERE chat = ? GROUP BY sticker_id ORDER BY MAX(rowid) DESC')
      .all(chat) as { id: number }[];
    return rows.map((r) => r.id);
  }

  recordSticker(chat: string, id: number): void {
    this.db.prepare('INSERT INTO sticker_history (chat, sticker_id, used_at) VALUES (?, ?, ?)').run(chat, id, Date.now());
  }

  pruneStickerHistory(maxAgeMs = 14 * 86_400_000): void {
    this.db.prepare('DELETE FROM sticker_history WHERE used_at < ?').run(Date.now() - maxAgeMs);
  }

  close(): void {
    this.db.close();
  }
}
