import { UserError } from '../../utils/errors.js';

const invalid = () => new UserError('Hitungannya tidak aku pahami. Contoh: (2+3)*4^2 atau sqrt(16)');

/** Kalkulator tanpa `eval`: + - * / % ^, kurung, sqrt, pi. Koma dibaca sebagai desimal. */
export function calculate(input: string): number {
  const source = input.toLowerCase().replace(/×|x/g, '*').replace(/÷|:/g, '/').replace(/,/g, '.').replace(/\s+/g, '');
  if (!source || source.length > 200) throw invalid();
  const tokens = source.match(/\d+(?:\.\d+)?|sqrt|pi|[-+*/%^()]/g) ?? [];
  if (tokens.join('') !== source) throw invalid();
  let at = 0;
  let depth = 0;
  const take = (...options: string[]) => (options.includes(tokens[at]!) ? tokens[at++] : undefined);

  function sum(): number {
    let value = product();
    for (let op; (op = take('+', '-')); ) value = op === '+' ? value + product() : value - product();
    return value;
  }
  function product(): number {
    let value = unary();
    for (let op; (op = take('*', '/', '%')); ) {
      const next = unary();
      value = op === '*' ? value * next : op === '/' ? value / next : value % next;
    }
    return value;
  }
  // Pangkat lebih kuat daripada minus di depan: -2^2 = -4.
  function unary(): number {
    if (++depth > 50) throw invalid();
    const value = take('-') ? -unary() : take('+') ? unary() : power();
    depth--;
    return value;
  }
  function power(): number {
    const base = atom();
    return take('^') ? base ** unary() : base;
  }
  function atom(): number {
    if (take('pi')) return Math.PI;
    if (take('sqrt')) return Math.sqrt(atom());
    if (take('(')) {
      const value = sum();
      if (!take(')')) throw invalid();
      return value;
    }
    const token = tokens[at++];
    if (!token || !/^\d/.test(token)) throw invalid();
    return Number(token);
  }

  const result = sum();
  if (at !== tokens.length) throw invalid();
  if (!Number.isFinite(result)) throw new UserError('Hasilnya tidak terdefinisi (dibagi nol atau terlalu besar)');
  return Number(result.toPrecision(12));
}
