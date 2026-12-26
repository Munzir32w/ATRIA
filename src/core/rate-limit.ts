const WINDOW_MS = 30_000;
const LIMIT = 10;

/**
 * Batas command per pengguna. `warn` hanya sekali per jendela, supaya peringatannya sendiri
 * tidak menjadi spam.
 * shortcut: hanya di memori dan angkanya tetap; jadikan konfigurasi kalau ada grup yang butuh lain.
 */
export function createRateLimiter(now = Date.now) {
  const users = new Map<string, { start: number; count: number }>();
  return (user: string): 'ok' | 'warn' | 'drop' => {
    const time = now();
    if (users.size > 1000) for (const [key, value] of users) if (time - value.start >= WINDOW_MS) users.delete(key);
    let entry = users.get(user);
    if (!entry || time - entry.start >= WINDOW_MS) users.set(user, (entry = { start: time, count: 0 }));
    entry.count++;
    if (entry.count <= LIMIT) return 'ok';
    return entry.count === LIMIT + 1 ? 'warn' : 'drop';
  };
}
