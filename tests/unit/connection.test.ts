import { DisconnectReason } from 'baileys';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { createReconnectPolicy, createUpdateHandler, type UpdateDeps } from '../../src/core/connection.js';
import { askLogin } from '../../src/core/login.js';

type Initiator = Parameters<ReturnType<typeof createReconnectPolicy>>[0]['initiatedBy'];
const ask = (statusCode: number, attempt = 1, paired = true, initiatedBy: Initiator = 'transport') =>
  createReconnectPolicy(() => paired)({ statusCode, attempt, initiatedBy, error: undefined, isLoggedIn: paired });

describe('kebijakan reconnect', () => {
  it('langsung menyambung setelah pairing (515)', () => expect(ask(DisconnectReason.restartRequired)).toBe(0));
  it('berhenti pada status fatal', () => {
    for (const code of [401, 403, 440, 411]) expect(ask(code)).toBe(false);
  });
  it('backoff naik dan dibatasi 60 detik', () => {
    expect(ask(428, 1)).toBeLessThan(1300);
    expect(ask(428, 4)).toBeGreaterThanOrEqual(8000);
    expect(ask(428, 50)).toBeLessThan(60_300);
  });
  it('sesi belum tertaut tidak berputar tanpa henti', () => {
    expect(ask(408, 3, false, 'local')).not.toBe(false); // QR habis: buat baru
    expect(ask(408, 4, false, 'local')).toBe(false);
  });
  it('tidak menyambung lagi kalau ditutup sendiri', () => expect(ask(428, 1, true, 'local')).toBe(false));
});

function deps(method: 'qr' | 'pairing', paired = false): UpdateDeps {
  return {
    login: method === 'qr' ? { method } : { method, phone: '6281234567890' },
    isPaired: () => paired,
    requestPairingCode: vi.fn(async () => 'ABCD1234'),
    showQR: vi.fn(),
    showPairingCode: vi.fn(),
    onStatus: vi.fn(),
    logger: pino({ level: 'silent' }),
  };
}

describe('update koneksi', () => {
  it('menampilkan setiap QR baru', async () => {
    const d = deps('qr');
    const handle = createUpdateHandler(d);
    await handle({ qr: 'satu' });
    await handle({ qr: 'dua' });
    expect(d.showQR).toHaveBeenCalledTimes(2);
  });
  it('meminta pairing code sekali per koneksi', async () => {
    const d = deps('pairing');
    const handle = createUpdateHandler(d);
    await handle({ qr: 'a' });
    await handle({ qr: 'b' });
    expect(d.requestPairingCode).toHaveBeenCalledExactlyOnceWith('6281234567890');
    await handle({ connection: 'close' });
    await handle({ qr: 'c' });
    expect(d.requestPairingCode).toHaveBeenCalledTimes(2);
    expect(d.showPairingCode).toHaveBeenCalledWith('ABCD1234');
  });
  it('tidak menawarkan QR untuk sesi yang sudah tertaut', async () => {
    const d = deps('qr', true);
    await createUpdateHandler(d)({ qr: 'x', connection: 'open' });
    expect(d.showQR).not.toHaveBeenCalled();
    expect(d.onStatus).toHaveBeenCalledWith('online');
  });
});

describe('pilihan login', () => {
  const answers = (...list: string[]) => async () => list.shift()!;
  it('QR', async () => expect(await askLogin(answers('9', '1'), () => {})).toEqual({ method: 'qr' }));
  it('pairing dengan validasi nomor', async () => {
    const print = vi.fn();
    expect(await askLogin(answers('2', '081234', '62 812 3456 7890'), print)).toEqual({
      method: 'pairing',
      phone: '6281234567890',
    });
    expect(print).toHaveBeenCalledTimes(2);
  });
});
