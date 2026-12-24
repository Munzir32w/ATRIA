import { describe, expect, it } from 'vitest';
import { parseAiProviders } from '../../src/config/ai.js';
import { formatAnswer, splitText } from '../../src/services/ai/format.js';

describe('konfigurasi AI', () => {
  it('satu key saja cukup, dengan preset bawaan', () => {
    const [only, ...rest] = parseAiProviders({ AI_GEMINI_API_KEY: 'k' });
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ name: 'gemini', type: 'gemini', model: 'gemini-3.8-flash', timeoutMs: 30_000 });
    expect(parseAiProviders({})).toEqual([]);
  });
  it('urut prioritas, bisa dimatikan, dan menerima penyedia tambahan', () => {
    const env = {
      AI_PROVIDERS: 'groq,openrouter,lokal',
      AI_GROQ_API_KEY: 'a',
      AI_GROQ_PRIORITY: '9',
      AI_OPENROUTER_API_KEY: 'b',
      AI_OPENROUTER_ENABLED: 'false',
      AI_LOKAL_API_KEY: 'c',
      AI_LOKAL_BASE_URL: 'http://127.0.0.1:1234/v1/',
      AI_LOKAL_MODEL: 'm',
    };
    expect(parseAiProviders(env).map((p) => p.name)).toEqual(['lokal', 'groq']);
    expect(parseAiProviders(env)[0]!.baseUrl).toBe('http://127.0.0.1:1234/v1');
  });
  it('menolak konfigurasi berbahaya atau tidak lengkap', () => {
    const custom = { AI_PROVIDERS: 'x', AI_X_API_KEY: 'k', AI_X_MODEL: 'm' };
    expect(() => parseAiProviders(custom)).toThrow(/BASE_URL/);
    expect(() => parseAiProviders({ ...custom, AI_X_BASE_URL: 'http://api.example.com' })).toThrow(/https/);
    expect(() => parseAiProviders({ ...custom, AI_X_BASE_URL: 'https://a.example', AI_X_TIMEOUT_MS: '1' })).toThrow(/angka/);
    expect(() => parseAiProviders({ AI_PROVIDERS: 'a,b,c,d,e,f,g,h,i,j' })).toThrow(/maksimal 9/);
  });
});

describe('format jawaban', () => {
  it('selalu diawali ~Atria di baris sendiri, tanpa dobel', () => {
    expect(formatAnswer('{"a": 1}')).toEqual(['~Atria\n{"a": 1}']);
    expect(formatAnswer('~Atria\nhalo')).toEqual(['~Atria\nhalo']);
    expect(formatAnswer('~ atria: halo')).toEqual(['~Atria\nhalo']);
  });
  it('memotong pesan panjang tanpa merusak blok kode atau emoji', () => {
    const code = '```\n' + 'const a = 1;\n'.repeat(20) + '```';
    const parts = splitText(code, 100);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.match(/```/g)).toHaveLength(2);
    for (const part of splitText('🌸'.repeat(200), 101)) expect(part).not.toMatch(/[\uD800-\uDBFF]$/);
    for (const message of formatAnswer('kata '.repeat(2000))) expect(message.startsWith('~Atria\n')).toBe(true);
  });
});
