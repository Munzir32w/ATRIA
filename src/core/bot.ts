import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { DisconnectReason, downloadMediaMessage } from 'baileys';
import qrcode from 'qrcode-terminal';
import { createRegistry } from '../commands/index.js';
import { loadConfig, ROOT } from '../config/env.js';
import { Database } from '../database/index.js';
import { checkDependencies, platformLabel } from '../platform/index.js';
import { JobQueue } from '../queue/index.js';
import { AiAssistant } from '../services/ai/assistant.js';
import { AiManager } from '../services/ai/manager.js';
import { AtriaPlay } from '../services/atria-play/client.js';
import { Game } from '../services/game/index.js';
import { GroupDirectory } from '../services/group/directory.js';
import { cleanTempDirs } from '../services/media/files.js';
import { createLinkPreview } from '../services/preview/index.js';
import { Reactions } from '../services/reactions/index.js';
import { PocketTts } from '../services/tts/index.js';
import type { BotInfo } from '../types/index.js';
import { renderDashboard } from '../utils/dashboard.js';
import { formatUptime, memoryMB } from '../utils/format.js';
import { createLogger } from '../utils/logger.js';
import { openSession, quarantineSession } from './auth.js';
import { createConnection } from './connection.js';
import { createMessageHandler } from './events.js';
import { EXIT_NEEDS_ATTENTION, setupLifecycle } from './lifecycle.js';
import { askLogin, type Login } from './login.js';

const HEARTBEAT_MS = 15 * 60_000;

async function chooseLogin(): Promise<Login> {
  if (!process.stdin.isTTY) return { method: 'qr' };
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => process.exit(130));
  try {
    return await askLogin((q) => rl.question(q), console.log);
  } finally {
    rl.close();
  }
}

export async function startBot(): Promise<void> {
  // File sesi, database, dan log hanya boleh dibaca pemiliknya.
  process.umask(0o077);
  const db = new Database(join(ROOT, 'data', 'atria.db'));
  const config = loadConfig(db.settings());
  const logger = createLogger(config.logLevel, join(ROOT, 'logs'));
  const registry = createRegistry();
  db.registerCommands(registry.all().map((c) => c.name));

  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const info: BotInfo = {
    version,
    status: 'offline',
    messagesProcessed: 0,
    dependencies: await checkDependencies(),
  };
  await cleanTempDirs(config.tempDir);
  db.pruneSent();
  const ai = new AiAssistant(new AiManager(config.ai, db, logger), config.botName);
  const queue = new JobQueue(config.maxConcurrentJobs);
  const voiceQueue = new JobQueue(2);
  const gameQueue = new JobQueue(3);
  const game = new Game(db.game, new AtriaPlay(config.atriaPlayKey, logger));
  const tts = new PocketTts(
    config.tts.python,
    [join(ROOT, 'scripts', 'tts_worker.py'), '--config', config.tts.model, '--voice', config.tts.voice, `--eos=${config.tts.eosThreshold}`, `--temp=${config.tts.temperature}`],
    config.tts.timeoutMs,
  );
  const reactions = new Reactions(
    db,
    join(ROOT, 'assets', 'atria-reactions'),
    join(ROOT, 'assets', 'sticker-packs', 'generated'),
    config.tempDir,
    logger,
  );
  db.pruneStickerHistory();
  // Di latar belakang: konversi pertama butuh beberapa detik dan tidak perlu menahan koneksi.
  void reactions.sync().then(
    (result) => logger.info(result, 'stiker reaksi siap'),
    (error: unknown) => logger.error({ err: error }, 'sinkronisasi stiker reaksi gagal'),
  );
  const session = await openSession(config.sessionDir);
  const login: Login = session.isPaired() ? { method: 'qr' } : await chooseLogin();

  const dashboard = () => {
    const online = info.status === 'online';
    const available = (ok: boolean) => (ok ? 'Available' : 'Missing');
    console.log(
      renderDashboard(
        [`${config.botName} WHATSAPP`, `BOT v${version}`],
        [
          [
            ['Connection', online ? 'Connected' : 'Connecting'],
            ['Runtime', `Node.js ${process.version}`],
            ['WhatsApp', online ? 'Online' : 'Offline'],
            ['Database', 'Connected'],
            ['FFmpeg', available(info.dependencies.ffmpeg)],
            ['yt-dlp', available(info.dependencies.ytdlp)],
            ['AI', config.ai.length ? `${config.ai.length} penyedia` : 'Belum diatur'],
          ],
          [
            ['Commands', String(registry.all().length)],
            ['Platform', platformLabel()],
            ['Mode', 'Multi Device'],
            ['Uptime', formatUptime(process.uptime())],
            ['Memory', `${memoryMB()} MB`],
            ['Messages', String(info.messagesProcessed)],
            ['Media jobs', String(queue.running)],
          ],
        ],
      ),
    );
  };

  const connection = createConnection({
    session,
    login,
    logger,
    showQR(qr) {
      console.log('\nScan QR ini: WhatsApp > Perangkat Tertaut > Tautkan perangkat (QR berganti otomatis)\n');
      qrcode.generate(qr, { small: true });
    },
    showPairingCode(code) {
      // Sengaja lewat console, bukan logger, supaya kode tidak tersimpan di file log.
      console.log(
        `\nPairing code: ${code.slice(0, 4)}-${code.slice(4)}\n` +
          'Di HP: Perangkat Tertaut > Tautkan perangkat > "Tautkan dengan nomor telepon saja".\n',
      );
    },
    onStatus(status) {
      info.status = status;
      if (status === 'online') dashboard();
    },
    onStop(statusCode) {
      if (statusCode === DisconnectReason.loggedOut) {
        logger.error(`sesi sudah logout. Disimpan di ${quarantineSession(config.sessionDir)}; jalankan lagi untuk menautkan ulang.`);
      } else if (statusCode === DisconnectReason.connectionReplaced) {
        logger.error('sesi ini dipakai proses lain. Matikan proses satunya lalu jalankan lagi.');
      } else if (!session.isPaired()) {
        logger.error(`belum berhasil tertaut (kode ${statusCode}). Jalankan lagi untuk mencoba.`);
      } else {
        logger.error(`WhatsApp menolak koneksi (kode ${statusCode}). Periksa akun sebelum menjalankan lagi.`);
      }
      void shutdown(EXIT_NEEDS_ATTENTION, 'koneksi berhenti');
    },
  });

  const groups = new GroupDirectory((jid) => connection.socket.groupMetadata(jid));
  connection.socket.ev.on('group-participants.update', ({ id }) => groups.invalidate(id));
  connection.socket.ev.on('groups.update', (updates) => {
    for (const { id } of updates) if (id) groups.invalidate(id);
  });

  connection.socket.ev.on(
    'messages.upsert',
    createMessageHandler({
      config,
      db,
      registry,
      info,
      logger,
      send: (...args) => connection.socket.sendMessage(...args),
      queue,
      ai,
      tts,
      reactions,
      voiceQueue,
      game,
      gameQueue,
      typing: (chat) => connection.socket.sendPresenceUpdate('composing', chat),
      groups,
      self: () => ({ id: connection.socket.user?.id, lid: connection.socket.user?.lid }),
      pnForLid: (lid) => connection.socket.signalRepository.lidMapping.getPNForLID(lid),
      linkPreview: createLinkPreview({
        upload: (...args) => connection.socket.waUploadToServer(...args),
        tempDir: config.tempDir,
        logger,
      }),
      download: (message, signal) =>
        downloadMediaMessage(
          message,
          'stream',
          { options: { signal } },
          { logger: connection.logger, reuploadRequest: connection.socket.updateMediaMessage },
        ),
    }),
  );

  const shutdown = setupLifecycle(logger, async () => {
    queue.shutdown();
    voiceQueue.shutdown();
    gameQueue.shutdown();
    tts.close();
    await connection.stop();
    db.close();
  });

  setInterval(() => {
    logger.info(
      { memoryMB: memoryMB(), messages: info.messagesProcessed, jobs: queue.running, status: info.status },
      'masih hidup',
    );
  }, HEARTBEAT_MS).unref();

  dashboard();
  connection.start();
}
