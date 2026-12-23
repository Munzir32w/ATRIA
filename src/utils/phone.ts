/** Nomor internasional tanpa "+" (8-15 digit), atau null kalau tidak valid. */
export function normalizePhone(input: string): string | null {
  const digits = input.trim().replace(/[\s()+-]/g, '');
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}
