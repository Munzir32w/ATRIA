import { describe, expect, it } from 'vitest';
import { parseVoiceReply } from '../../src/services/ai/voice.js';
import { cleanSpeech, cutSpeech, terbilang } from '../../src/services/tts/text.js';

describe('jawaban .aiv', () => {
  it('membaca JSON, termasuk yang dibungkus ```', () => {
    expect(parseVoiceReply('{"answer":"Halo","expression":"happy"}')).toEqual({ answer: 'Halo', expression: 'happy' });
    expect(parseVoiceReply('~Atria\n```json\n{"answer":"Hai","expression":"SHY"}\n```')).toEqual({ answer: 'Hai', expression: 'shy' });
  });

  it('jatuh ke neutral kalau tidak valid', () => {
    expect(parseVoiceReply('{"answer":"a","expression":"marah besar"}').expression).toBe('neutral');
    expect(parseVoiceReply('Cuma teks biasa')).toEqual({ answer: 'Cuma teks biasa', expression: 'neutral' });
    expect(parseVoiceReply('{"answer":"Jawaban yang terpo')).toEqual({ answer: 'Jawaban yang terpo', expression: 'neutral' });
  });

  it('menulis angka dengan kata', () => {
    expect(terbilang('15')).toBe('lima belas');
    expect(terbilang('100')).toBe('seratus');
    expect(terbilang('2026')).toBe('dua ribu dua puluh enam');
    expect(terbilang('1250000')).toBe('satu juta dua ratus lima puluh ribu');
    expect(terbilang('081')).toBe('nol delapan satu');
    expect(cleanSpeech('Harganya 1.500 atau 2,5% ya')).toBe('Harganya seribu lima ratus atau dua koma lima persen ya');
    expect(cleanSpeech('2+2 = 4')).toBe('dua tambah dua sama dengan empat');
  });

  it('membuang kaomoji, emoji, markdown, dan tanda seru', () => {
    expect(cleanSpeech('Yatta! *Bisa* kok (≧▽≦) 🐱 (｡•̀ᴗ-)✧ anak-anak~')).toBe('Yatta. Bisa kok anak-anak');
    expect(cleanSpeech('(⊙_⊙) Ehh? Beneran (misalnya ini) ya.')).toBe('Ehh? Beneran, misalnya ini, ya.');
  });

  it('memotong jawaban panjang di akhir kalimat', () => {
    const cut = cutSpeech('Ini satu kalimat. '.repeat(40), 100);
    expect(cut.length).toBeLessThanOrEqual(100);
    expect(cut.endsWith('kalimat.')).toBe(true);
  });
});
