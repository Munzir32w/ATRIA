// Socket Baileys asli melawan server lokal yang selalu memutus. Tidak menyentuh WhatsApp.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openSession } from '../../src/core/auth.js';
import { createConnection } from '../../src/core/connection.js';

const root = mkdtempSync(join(tmpdir(), 'atria-conn-'));
let hits: number[] = [];
const server = createServer().on('upgrade', (_req, socket) => {
  hits.push(Date.now());
  socket.destroy();
});
let url = '';

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

async function connect(name: string, paired: boolean) {
  hits = [];
  const session = await openSession(join(root, name));
  if (paired) {
    session.state.creds.account = {};
    session.state.creds.me = { id: '6281234567890:1@s.whatsapp.net' };
  }
  const onStop = vi.fn();
  const connection = createConnection({
    session,
    login: { method: 'qr' },
    logger: pino({ level: 'silent' }),
    showQR: () => {},
    showPairingCode: () => {},
    onStatus: () => {},
    onStop,
    socketOverrides: { waWebSocketUrl: url },
  });
  connection.start();
  return { connection, onStop };
}

describe('pemulihan koneksi', () => {
  it('sesi tertaut terus mencoba dengan jeda yang membesar, berhenti saat stop()', async () => {
    const { connection, onStop } = await connect('paired', true);
    await sleep(4_200);
    await connection.stop();
    const count = hits.length;
    expect(count).toBe(3); // t = 0, ~1 dtk, ~3 dtk
    expect(hits[2]! - hits[1]!).toBeGreaterThan(hits[1]! - hits[0]!);
    await sleep(4_500);
    expect(hits.length).toBe(count);
    expect(onStop).not.toHaveBeenCalled();
  }, 20_000);

  it('sesi belum tertaut menyerah setelah 3 kali ulang', async () => {
    const { connection, onStop } = await connect('baru', false);
    await vi.waitFor(() => expect(onStop).toHaveBeenCalledOnce(), { timeout: 12_000 });
    expect(hits.length).toBe(4);
    await connection.stop();
  }, 20_000);
});
