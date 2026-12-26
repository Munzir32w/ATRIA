const UNITS = ['nol', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan'];

function spell(n: number): string {
  if (n < 10) return UNITS[n]!;
  const rest = (size: number) => (n % size ? ` ${spell(n % size)}` : '');
  const many = (size: number, name: string) => `${spell(Math.floor(n / size))} ${name}${rest(size)}`;
  if (n === 10) return 'sepuluh';
  if (n === 11) return 'sebelas';
  if (n < 20) return `${UNITS[n - 10]} belas`;
  if (n < 100) return many(10, 'puluh');
  if (n < 200) return `seratus${rest(100)}`;
  if (n < 1000) return many(100, 'ratus');
  if (n < 2000) return `seribu${rest(1000)}`;
  if (n < 1e6) return many(1000, 'ribu');
  if (n < 1e9) return many(1e6, 'juta');
  if (n < 1e12) return many(1e9, 'miliar');
  return many(1e12, 'triliun');
}

const digits = (text: string) => [...text].map((d) => UNITS[Number(d)]).join(' ');

/** Angka ditulis dengan kata, karena model tidak mengenal digit. */
export function terbilang(whole: string): string {
  // Nomor telepon, kode, dan angka raksasa dibaca per digit.
  if ((whole.length > 1 && whole.startsWith('0')) || whole.length > 15) return digits(whole);
  return spell(Number(whole));
}

const NUMBER = /(\d{1,3}(?:\.\d{3})+(?!\d)|\d+)(?:[.,](\d+))?(\s?%)?/g;

/** Teks jawaban menjadi teks yang enak dibacakan: tanpa kaomoji, emoji, simbol format, dan digit. */
export function cleanSpeech(text: string): string {
  return (
    text
      // Kaomoji: kurung berisi simbol aneh, beserta hiasan yang menempel setelahnya.
      .replace(/[(（][^()（）]*[^\p{Script=Latin}\p{N}\s.,?!'"%:;/()（）-][^()（）]*[)）][^\s\p{L}]*/gu, ' ')
      .replace(/(\d)\s*\+\s*(?=\d)/g, '$1 tambah ')
      .replace(/(\d)\s*=\s*(?=\d)/g, '$1 sama dengan ')
      .replace(NUMBER, (_, whole: string, decimal?: string, percent?: string) =>
        ` ${terbilang(whole.replaceAll('.', ''))}${decimal ? ` koma ${digits(decimal)}` : ''}${percent ? ' persen' : ''} `,
      )
      .replaceAll('&', ' dan ')
      .replace(/!+/g, '.') // tanda seru tidak ada di kosakata model
      .replace(/\s*[(（]\s*/g, ', ')
      .replace(/\s*[)）]/g, ',')
      .replace(/[^\p{Script=Latin}\s.,?'":;-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .replace(/ ([.,?:;])/g, '$1')
      .replace(/([.,?:;])[.,:;]+/g, '$1')
      .replace(/^[\s.,?:;-]+/, '')
      .trim()
  );
}

/** Potong di akhir kalimat (atau kata) supaya audio tidak lewat 30 detik. */
export function cutSpeech(text: string, max = 400): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max + 1);
  const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '));
  if (sentence >= max / 2) return head.slice(0, sentence + 1);
  return `${head.slice(0, head.lastIndexOf(' ')).replace(/[,:;]$/, '')}.`;
}
