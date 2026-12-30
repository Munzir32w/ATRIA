import { describe, expect, it } from 'vitest';
import { createRegistry } from '../../src/commands/index.js';
import { CommandRegistry } from '../../src/commands/registry.js';
import type { Command } from '../../src/types/index.js';

const fake = (name: string, aliases?: string[]): Command => ({
  name,
  aliases,
  category: 'GENERAL',
  description: '-',
  permission: 'all',
  run: async () => {},
});

describe('registry', () => {
  it('menemukan lewat nama atau alias', () => {
    const registry = new CommandRegistry().register(fake('ping', ['p']));
    expect(registry.find('PING')?.name).toBe('ping');
    expect(registry.find('p')?.name).toBe('ping');
    expect(registry.find('x')).toBeUndefined();
  });
  it('menolak nama atau alias ganda', () => {
    expect(() => new CommandRegistry().register(fake('a', ['x']), fake('b', ['x']))).toThrow(/ganda/);
  });
  it('command bawaan terdaftar tanpa bentrok', () => {
    expect(createRegistry().all().map((c) => c.name)).toEqual([
      'menu', 'help', 'ping', 'runtime', 'status', 'owner', 'ai', 'aiv', 'tessuara', 's', 'sa', 'ttdl', 'fbdl', 'igdl', 'xdl', 'ytdl', 'ytmp3', 'addvip', 'addvvip', 'delvip', 'stickerlist', 'stickerinfo', 'stickercount', 'stickersearch', 'bot', 'tagall', 'hidetag', 'groupinfo', 'linkgroup', 'revoke', 'welcome', 'goodbye', 'antilink', 'antispam', 'setname', 'setdesc', 'promote', 'demote', 'kick', 'add', 'mute', 'unmute', 'calc', 'translate', 'define', 'weather', 'qr', 'readqr', 'shortlink', 'ssweb', 'toimg', 'tourl', 'tts', 'stt', 'remind', 'rpgm', 'img', 'mancing', 'inventory', 'jual', 'kunci', 'koleksi', 'gacha', 'petku', 'pilihpet', 'pet', 'namapet', 'makan', 'lepas', 'saldo', 'truth', 'dare', 'fact', 'quote', 'joke', 'motivation', 'quiz', 'mathquiz', 'family100', 'suit', 'ship', 'tictactoe', 'w', 'husbu', 'waifulist', 'husbulist', 'profile', 'level', 'daily', 'streak', 'rep', 'afk', 'top',
    ]);
  });
});
