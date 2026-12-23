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
    `);
  }

  /** Baris BOT_NAME, OWNER_NUMBER, atau PREFIX di tabel settings menimpa .env. */
  settings(): Record<string, string> {
    const rows = this.db
      .prepare(`SELECT key, value FROM settings WHERE key IN ('BOT_NAME', 'OWNER_NUMBER', 'PREFIX')`)
      .all() as { key: string; value: string }[];
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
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
