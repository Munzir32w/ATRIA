/** Tanggal `YYYY-MM-DD` menurut zona waktu bot, untuk streak dan hadiah harian. */
export const dayOf = (time: number, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(time);
export const yesterdayOf = (time: number, timeZone: string) => dayOf(time - 86_400_000, timeZone);

const UNITS: Record<string, number> = { m: 1, menit: 1, j: 60, jam: 60, h: 1440, d: 1440, hari: 1440 };
export const MAX_REMINDER_MS = 30 * 86_400_000;

/** `10m`, `1j30m`, `2hari`, atau jam `14:30` (hari ini, atau besok kalau sudah lewat). */
export function reminderTime(word: string, now: number, timeZone: string): number | null {
  const clock = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/.exec(word);
  if (clock) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
    const [hour, minute] = parts.split(':').map(Number) as [number, number];
    let delta = Number(clock[1]) * 60 + Number(clock[2]) - (hour * 60 + minute);
    if (delta <= 0) delta += 1440;
    return now - (now % 60_000) + delta * 60_000;
  }
  const lower = word.toLowerCase();
  if (!/^(\d{1,4}(menit|jam|hari|m|j|h|d))+$/.test(lower)) return null;
  const minutes = [...lower.matchAll(/(\d+)([a-z]+)/g)].reduce((total, [, value, unit]) => total + Number(value) * UNITS[unit!]!, 0);
  const at = now + minutes * 60_000;
  return minutes >= 1 && at - now <= MAX_REMINDER_MS ? at : null;
}
