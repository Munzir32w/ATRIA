import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** SQLite bawaan Node: tidak perlu kompilasi modul native di Termux. */
export class Database {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS commands (name TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, commands INTEGER NOT NULL, last_seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS usage (command TEXT PRIMARY KEY, count INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sent (id TEXT PRIMARY KEY, created INTEGER NOT NULL);
    `);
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

  close(): void {
    this.db.close();
  }
}
