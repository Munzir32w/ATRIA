import type { Logger } from 'pino';

/** Kode keluar "butuh tindakan manusia": atur PM2/systemd supaya tidak restart. */
export const EXIT_NEEDS_ATTENTION = 78;

export function setupLifecycle(logger: Logger, cleanup: () => Promise<void>) {
  let closing = false;
  async function shutdown(code: number, reason: string): Promise<void> {
    if (closing) return;
    closing = true;
    try {
      logger.info(`mematikan bot (${reason})`);
    } catch {
      // Terminalnya sudah ditutup; pembersihan tetap jalan.
    }
    setTimeout(() => process.exit(code), 10_000).unref();
    try {
      await cleanup();
    } catch (error) {
      logger.error({ err: error }, 'gagal membersihkan saat shutdown');
    }
    process.exit(code);
  }
  // SIGHUP: dikirim saat sesi tmux atau terminal ditutup.
  process.stdout.on('error', () => {});
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void shutdown(0, signal));
  process.on('unhandledRejection', (error) => logger.error({ err: error }, 'promise tidak tertangani'));
  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'error fatal');
    void shutdown(1, 'error fatal');
  });
  return shutdown;
}
