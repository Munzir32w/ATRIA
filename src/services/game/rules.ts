/** Angka permainan di satu tempat. Uang disimpan sebagai bilangan bulat 1/100 koin. */
export const RULES = {
  fishCooldownMs: 30_000,
  bagSize: 100,
  gachaPrice: 100_00, // gacha pertama gratis
  gachaCooldownMs: 60_000,
  maxPets: 30,
  feedPrice: 10_00,
  feedXp: 10,
  feedCooldownMs: 6 * 3_600_000,
  xpPerLevel: 50,
  nicknameLength: 20,
  pageSize: 10,
} as const;

export const coins = (cents: number) => `🪙${(cents / 100).toFixed(2)}`;
export const toCents = (price: number | null | undefined) => Math.round((price ?? 0) * 100);
export const level = (xp: number) => Math.floor(xp / RULES.xpPerLevel) + 1;

export function duration(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds} detik`;
  const minutes = Math.ceil(seconds / 60);
  return minutes < 60 ? `${minutes} menit` : `${Math.floor(minutes / 60)} jam ${minutes % 60} menit`;
}
