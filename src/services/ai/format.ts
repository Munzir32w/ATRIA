export const AI_MARK = '~Atria';
const MAX_CHUNK = 3500;

/** Memotong di batas paragraf/baris/spasi; blok kode yang terbelah ditutup lalu dibuka lagi. */
export function splitText(text: string, max = MAX_CHUNK): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = max;
    for (const separator of ['\n\n', '\n', ' ']) {
      const at = rest.lastIndexOf(separator, max);
      if (at >= max / 2) {
        cut = at;
        break;
      }
    }
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1]!)) cut--; // jangan membelah emoji
    let part = rest.slice(0, cut);
    rest = rest.slice(cut).replace(/^\n+/, '');
    if ((part.match(/```/g)?.length ?? 0) % 2 === 1) {
      part += '\n```';
      rest = '```\n' + rest;
    }
    chunks.push(part);
  }
  chunks.push(rest);
  return chunks;
}

export const stripMark = (text: string) => text.replace(/^\s*~\s*atria\b[ \t:]*\n?/i, '').trim();

/** Setiap pesan jawaban AI diawali penanda di baris tersendiri, jadi kode/JSON tidak rusak. */
export const formatAnswer = (text: string) => splitText(stripMark(text)).map((part) => `${AI_MARK}\n${part}`);
