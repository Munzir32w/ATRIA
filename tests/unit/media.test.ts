import type { WAMessage } from 'baileys';
import { describe, expect, it } from 'vitest';
import { sniff } from '../../src/services/media/sniff.js';
import { findMedia } from '../../src/services/media/source.js';
import { firstThatFits, SOUND_PRESETS, SOUND_STICKER_LIMIT } from '../../src/services/sticker/index.js';

const head = (text: string) => Buffer.from(text.padEnd(32, '\0'), 'latin1');

describe('deteksi format dari isi file', () => {
  it('mengenali format yang didukung', () => {
    expect(sniff(head('\x89PNG\r\n\x1a\n'))).toBe('png_pipe');
    expect(sniff(head('\xff\xd8\xff\xe0'))).toBe('jpeg_pipe');
    expect(sniff(head('RIFF....WEBPVP8 '))).toBe('webp_pipe');
    expect(sniff(head('RIFF....WAVE'))).toBe('wav');
    expect(sniff(head('....ftypisom'))).toBe('mov');
    expect(sniff(head('OggS'))).toBe('ogg');
    expect(sniff(head('ID3'))).toBe('mp3');
  });
  it('menolak playlist, teks, HEIC, dan WebP animasi', () => {
    for (const bad of ['#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd', "ffconcat version 1.0\nfile '/etc/passwd'", '<svg>', '....ftypheic']) {
      expect(sniff(head(bad))).toBeNull();
    }
    expect(sniff(head('RIFF....WEBPVP8X\x0a\0\0\0\x02'))).toBeNull();
  });
});

const msg = (message: object) => ({ key: { remoteJid: 'a@s.whatsapp.net', id: 'x' }, message }) as WAMessage;
const reply = (quotedMessage: object) =>
  msg({ extendedTextMessage: { text: '.s', contextInfo: { stanzaId: 'asli', participant: 'b@s.whatsapp.net', quotedMessage } } });

describe('sumber media', () => {
  it('media dengan caption', () => {
    expect(findMedia(msg({ imageMessage: { caption: '.s', fileLength: 10 } }))?.size).toBe(10);
  });
  it('media yang dibalas memakai id pesan aslinya', () => {
    const source = findMedia(reply({ audioMessage: { fileLength: 5 } }))!;
    expect(source.message.key).toMatchObject({ id: 'asli', participant: 'b@s.whatsapp.net' });
    expect(source.quotedViewOnce).toBe(false);
  });
  it('menandai media sekali lihat yang dibalas', () => {
    expect(findMedia(reply({ imageMessage: { viewOnce: true } }))?.quotedViewOnce).toBe(true);
    expect(findMedia(reply({ viewOnceMessageV2: { message: { videoMessage: {} } } }))?.quotedViewOnce).toBe(true);
  });
  it('tanpa media', () => {
    expect(findMedia(msg({ conversation: '.s' }))).toBeNull();
    expect(findMedia(reply({ conversation: 'halo' }))).toBeNull();
  });
});

describe('preset stiker bersuara', () => {
  it('urutan Ryzumi: dari 512 px turun sampai 224 px, fps tidak pernah naik lagi', () => {
    expect(SOUND_PRESETS[0]).toEqual({ fps: 20, px: 512, quality: 50 });
    expect(SOUND_PRESETS.at(-1)).toMatchObject({ px: 224 });
    for (let i = 1; i < SOUND_PRESETS.length; i++) {
      expect(SOUND_PRESETS[i]!.fps).toBeLessThanOrEqual(SOUND_PRESETS[i - 1]!.fps);
      expect(SOUND_PRESETS[i]!.px).toBeLessThanOrEqual(SOUND_PRESETS[i - 1]!.px);
    }
    expect(SOUND_STICKER_LIMIT).toBe(950 * 1024);
  });
});

describe('pemilihan preset', () => {
  const presets = [75, 50, 35, 25, 10].map((quality) => ({ px: 512, fps: 15, quality }));
  const run = async (bytesAtQ50: number) => {
    const tried: number[] = [];
    const result = await firstThatFits(presets, 1, 950, async ({ quality }) => {
      tried.push(quality);
      return Buffer.alloc(Math.round((bytesAtQ50 * (0.45 + quality / 90)) / (0.45 + 50 / 90)));
    }).catch(() => null);
    return { tried, quality: result?.preset.quality };
  };
  it('melompat ke preset yang diperkirakan muat', async () => {
    expect(await run(900)).toEqual({ tried: [50], quality: 50 });
    expect(await run(1210)).toEqual({ tried: [50, 25], quality: 25 });
    expect((await run(9000)).tried).toEqual([50, 10]);
  });
});
