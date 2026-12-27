import type { DatabaseSync } from 'node:sqlite';

export interface GroupSettings {
  welcome: number;
  welcomeText: string | null;
  goodbye: number;
  goodbyeText: string | null;
  antilink: 'off' | 'delete' | 'kick';
  antispam: number;
  spamMax: number;
  spamSeconds: number;
  botOff: number;
}

const COLUMNS = {
  welcome: 'welcome',
  welcomeText: 'welcome_text',
  goodbye: 'goodbye',
  goodbyeText: 'goodbye_text',
  antilink: 'antilink',
  antispam: 'antispam',
  spamMax: 'spam_max',
  spamSeconds: 'spam_seconds',
  botOff: 'bot_off',
} as const satisfies Record<keyof GroupSettings, string>;

const DEFAULTS: GroupSettings = {
  welcome: 0, welcomeText: null, goodbye: 0, goodbyeText: null, antilink: 'off', antispam: 0, spamMax: 6, spamSeconds: 5, botOff: 0,
};

/** Pengaturan per grup. Semua fitur pasif mati sampai admin menyalakannya. */
export class GroupStore {
  constructor(private readonly db: DatabaseSync) {}

  settings(chat: string): GroupSettings {
    const select = Object.entries(COLUMNS).map(([key, column]) => `${column} AS ${key}`);
    const row = this.db.prepare(`SELECT ${select.join(', ')} FROM group_settings WHERE chat = ?`).get(chat);
    return { ...DEFAULTS, ...(row as Partial<GroupSettings> | undefined) };
  }
  set<K extends keyof GroupSettings>(chat: string, key: K, value: GroupSettings[K]): void {
    this.db.prepare('INSERT OR IGNORE INTO group_settings (chat) VALUES (?)').run(chat);
    // Nama kolom berasal dari daftar tetap di atas, bukan dari pengguna.
    this.db.prepare(`UPDATE group_settings SET ${COLUMNS[key]} = ? WHERE chat = ?`).run(value, chat);
  }
  domains(chat: string): string[] {
    const rows = this.db.prepare('SELECT domain FROM group_domains WHERE chat = ? ORDER BY domain').all(chat);
    return (rows as { domain: string }[]).map((r) => r.domain);
  }
  allowDomain(chat: string, domain: string): void {
    this.db.prepare('INSERT OR IGNORE INTO group_domains (chat, domain) VALUES (?, ?)').run(chat, domain);
  }
  removeDomain(chat: string, domain: string): boolean {
    return !!this.db.prepare('DELETE FROM group_domains WHERE chat = ? AND domain = ?').run(chat, domain).changes;
  }
}
