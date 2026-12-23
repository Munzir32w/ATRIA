import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openSession, quarantineSession } from '../../src/core/auth.js';

const root = mkdtempSync(join(tmpdir(), 'atria-auth-'));
let previousUmask: number;
beforeAll(() => void (previousUmask = process.umask(0o077)));
afterAll(() => {
  process.umask(previousUmask);
  rmSync(root, { recursive: true, force: true });
});

describe('penyimpanan sesi di disk', () => {
  it('memulihkan sesi yang sama setelah dibuka ulang, dengan izin privat', async () => {
    const dir = join(root, 'sessions');
    const first = await openSession(dir);
    expect(first.isPaired()).toBe(false);
    first.state.creds.account = { details: new Uint8Array([1]) };
    await first.saveCreds();

    const second = await openSession(dir);
    expect(second.isPaired()).toBe(true);
    expect(Buffer.from(second.state.creds.noiseKey.private)).toEqual(Buffer.from(first.state.creds.noiseKey.private));
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, 'creds.json')).mode & 0o777).toBe(0o600);
  });

  it('memindahkan sesi logout tanpa menghapusnya', async () => {
    const dir = join(root, 'keluar');
    await (await openSession(dir)).saveCreds();
    const moved = quarantineSession(dir);
    expect(readdirSync(moved)).toContain('creds.json');
    expect((await openSession(dir)).isPaired()).toBe(false);
  });
});
