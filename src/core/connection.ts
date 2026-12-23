import makeWASocket, {
  DisconnectReason,
  makeCacheableSignalKeyStore,
  type ConnectionState,
  type ReconnectPolicy,
  type UserFacingSocketConfig,
} from 'baileys';
import type { Logger } from 'pino';
import type { ConnectionStatus } from '../types/index.js';
import type { Session } from './auth.js';
import type { Login } from './login.js';

export const MAX_UNPAIRED_RETRIES = 3;
const MAX_BACKOFF_MS = 60_000;
const FATAL = new Set<number>([
  DisconnectReason.loggedOut,
  DisconnectReason.forbidden,
  DisconnectReason.connectionReplaced,
  DisconnectReason.multideviceMismatch,
]);

export function createReconnectPolicy(isPaired: () => boolean): ReconnectPolicy {
  return ({ statusCode, initiatedBy, attempt }) => {
    if (statusCode === DisconnectReason.restartRequired) return 0; // wajib setelah pairing
    if (statusCode !== undefined && FATAL.has(statusCode)) return false;
    // Ditutup dari sisi kita hanya boleh disambung lagi kalau penyebabnya QR habis (408).
    if (initiatedBy === 'local' && statusCode !== DisconnectReason.timedOut) return false;
    if (!isPaired() && attempt > MAX_UNPAIRED_RETRIES) return false;
    return Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt - 1, 6)) + Math.floor(Math.random() * 250);
  };
}

export interface UpdateDeps {
  login: Login;
  isPaired: () => boolean;
  requestPairingCode: (phone: string) => Promise<string>;
  showQR: (qr: string) => void;
  showPairingCode: (code: string) => void;
  onStatus: (status: ConnectionStatus) => void;
  logger: Logger;
}

export function createUpdateHandler(deps: UpdateDeps) {
  // Sekali per koneksi: meminta berulang kali kena rate limit WhatsApp.
  let codeRequested = false;
  return async ({ connection, qr }: Partial<ConnectionState>): Promise<void> => {
    if (connection === 'close') codeRequested = false;
    if (connection) deps.onStatus(connection === 'open' ? 'online' : connection === 'close' ? 'offline' : 'connecting');
    if (!qr || deps.isPaired()) return;
    if (deps.login.method === 'qr') {
      deps.showQR(qr);
    } else if (!codeRequested) {
      codeRequested = true;
      try {
        deps.showPairingCode(await deps.requestPairingCode(deps.login.phone));
      } catch (error) {
        deps.logger.error({ err: error }, 'gagal meminta pairing code, dicoba lagi saat koneksi dibuka ulang');
      }
    }
  };
}

export interface ConnectionOptions {
  session: Session;
  login: Login;
  logger: Logger;
  showQR: (qr: string) => void;
  showPairingCode: (code: string) => void;
  onStatus: (status: ConnectionStatus) => void;
  /** Koneksi berhenti permanen; tidak akan disambung lagi. */
  onStop: (statusCode: number | undefined) => void;
  socketOverrides?: Partial<UserFacingSocketConfig>;
}

export function createConnection(options: ConnectionOptions) {
  const { session, logger } = options;
  // Level dikunci di 'warn': log debug Baileys bisa memuat materi kunci.
  const baileysLogger = logger.child({ mod: 'baileys' }, { level: 'warn' });
  const policy = createReconnectPolicy(session.isPaired);

  const socket = makeWASocket({
    auth: { creds: session.state.creds, keys: makeCacheableSignalKeyStore(session.state.keys, baileysLogger) },
    logger: baileysLogger,
    autoConnect: false,
    reconnect: (context) => {
      const delay = policy(context);
      if (delay === false) setImmediate(options.onStop, context.statusCode);
      else logger.warn(`koneksi terputus (kode ${context.statusCode}), sambung ulang dalam ${Math.round(delay / 1000)} dtk`);
      return delay;
    },
    syncFullHistory: false,
    markOnlineOnConnect: false,
    ...options.socketOverrides,
  });

  let saving: Promise<void> = Promise.resolve();
  socket.ev.on('creds.update', () => {
    saving = saving.then(session.saveCreds).catch((error: unknown) => logger.error({ err: error }, 'gagal menyimpan sesi'));
  });

  const handleUpdate = createUpdateHandler({
    ...options,
    isPaired: session.isPaired,
    requestPairingCode: (phone) => socket.requestPairingCode(phone),
  });
  socket.ev.on('connection.update', (update) => void handleUpdate(update));

  return {
    socket,
    logger: baileysLogger,
    // Kegagalan sudah ditangani lewat onStop.
    start: () => void socket.connect().catch(() => {}),
    async stop() {
      await socket.destroy();
      await saving;
    },
  };
}
