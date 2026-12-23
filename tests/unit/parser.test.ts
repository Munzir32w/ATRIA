import { describe, expect, it } from 'vitest';
import { extractText, parseCommand } from '../../src/commands/parser.js';

describe('parser', () => {
  it('tidak case-sensitive dan memisahkan argumen (termasuk URL)', () => {
    expect(parseCommand('  .TTDL https://vt.tiktok.com/x?a=1 lagi ', '.')).toEqual({
      name: 'ttdl',
      args: ['https://vt.tiktok.com/x?a=1', 'lagi'],
      rawArgs: 'https://vt.tiktok.com/x?a=1 lagi',
    });
  });
  it('mengabaikan teks biasa dan yang bukan command', () => {
    for (const text of ['halo', '.', '...', '.5 juta', '. ping']) expect(parseCommand(text, '.')).toBeNull();
  });
  it('mengikuti prefix dari konfigurasi', () => {
    expect(parseCommand('!ping', '!')?.name).toBe('ping');
    expect(parseCommand('.ping', '!')).toBeNull();
  });
  it('membaca caption media dan pesan sementara', () => {
    expect(extractText({ imageMessage: { caption: '.s' } })).toBe('.s');
    expect(extractText({ videoMessage: { caption: '.s' } })).toBe('.s');
    expect(extractText({ ephemeralMessage: { message: { extendedTextMessage: { text: '.ping' } } } })).toBe('.ping');
    expect(extractText({ stickerMessage: {} })).toBe('');
  });
});
