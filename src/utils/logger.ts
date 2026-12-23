import { mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { destination, multistream, pino, type Level, type Logger } from 'pino';
import { PinoPretty } from 'pino-pretty';

const MAX_LOG_BYTES = 5 * 1024 * 1024;

export function createLogger(level: Level, logDir: string): Logger {
  mkdirSync(logDir, { recursive: true, mode: 0o700 });
  const file = join(logDir, 'atria.log');
  // shortcut: rotasi hanya saat start; untuk proses berbulan-bulan pakai pm2-logrotate / logrotate.
  try {
    if (statSync(file).size > MAX_LOG_BYTES) renameSync(file, `${file}.1`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const terminal = PinoPretty({
    colorize: process.stdout.isTTY === true,
    translateTime: 'SYS:yyyy-mm-dd HH:MM:ss',
    ignore: 'pid,hostname',
    sync: true,
  });
  return pino(
    {
      level,
      redact: {
        paths: ['creds', 'keys', 'auth', '*.creds', '*.keys', '*.auth', '*.privKey', '*.private', 'pairingCode'],
        censor: '[rahasia]',
      },
    },
    multistream([
      { level, stream: terminal },
      { level, stream: destination({ dest: file, sync: true }) },
    ]),
  );
}
