import { describe, expect, it } from 'vitest';
import { parseConfig } from '../../src/config/env.js';
import { isTermux } from '../../src/platform/index.js';

describe('config', () => {
  it('tidak memakai $PREFIX milik Termux sebagai prefix command', () => {
    const termux = { PREFIX: '/data/data/com.termux/files/usr' };
    expect(parseConfig({}, termux).prefix).toBe('.');
    expect(parseConfig({ PREFIX: '!' }, termux).prefix).toBe('!');
    expect(isTermux(termux, 'linux')).toBe(true);
    expect(isTermux({}, 'android')).toBe(true);
    expect(isTermux({}, 'linux')).toBe(false);
  });
  it('menormalkan nomor owner dan menganggap nilai kosong sebagai default', () => {
    const config = parseConfig({ OWNER_NUMBER: '+62 812-3456-7890', LOG_LEVEL: '' }, {});
    expect(config.ownerNumber).toBe('6281234567890');
    expect(config.logLevel).toBe('info');
    expect(parseConfig({ OWNER_NUMBER: '' }, {}).ownerNumber).toBeUndefined();
  });
  it('menolak nilai tidak valid', () => {
    for (const bad of [{ OWNER_NUMBER: '0812345678' }, { PREFIX: 'abc' }, { MAX_CONCURRENT_JOBS: '0' }, { LOG_LEVEL: 'x' }]) {
      expect(() => parseConfig(bad, {})).toThrow();
    }
  });
  it('tabel settings menimpa .env', () => {
    expect(parseConfig({ PREFIX: '!', BOT_NAME: 'A' }, {}, { PREFIX: '#' }).prefix).toBe('#');
  });
});
