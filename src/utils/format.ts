export function formatUptime(totalSeconds: number): string {
  const s = Math.floor(totalSeconds);
  const days = Math.floor(s / 86_400);
  const clock = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  return days ? `${days} hari ${clock}` : clock;
}

export function memoryMB(): number {
  return Math.round(process.memoryUsage().rss / 1024 / 1024);
}
