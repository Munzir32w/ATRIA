// yt-dlp dan FFmpeg asli melawan server lokal. TikTok/Facebook/Instagram asli TIDAK diuji di sini.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloadAudio, downloadVideo } from '../../src/services/downloader/DownloaderManager.js';

const has = (command: string, arg: string) => spawnSync(command, [arg]).status === 0;
const ready = has('yt-dlp', '--version') && has('ffmpeg', '-version');
const root = mkdtempSync(join(tmpdir(), 'atria-dl-'));
const server = createServer((request, response) => {
  if (request.url === '/lambat.mp4') return; // tidak pernah menjawab
  try {
    const data = readFileSync(join(root, request.url!.slice(1)));
    response.writeHead(200, { 'content-type': 'video/mp4', 'content-length': data.length }).end(data);
  } catch {
    response.writeHead(404).end();
  }
});
let base = '';

const codecs = (path: string) =>
  execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', path]).toString().trim().split('\n').sort();
const run = (name: string, maxBytes = 20 * 1024 * 1024, signal = AbortSignal.timeout(60_000)) => {
  const dir = mkdtempSync(join(root, 'job-'));
  return downloadVideo(`${base}/${name}`, 'generic', dir, maxBytes, signal);
};

describe.skipIf(!ready)('unduhan dengan yt-dlp', () => {
  beforeAll(async () => {
    const source = ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-shortest', '-pix_fmt', 'yuv420p'];
    const make = (name: string, ...codec: string[]) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...source, ...codec, join(root, name)]);
    make('avc.mp4', '-c:v', 'libx264', '-c:a', 'aac');
    make('lain.mp4', '-c:v', 'mpeg4', '-c:a', 'libmp3lame');
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);
  afterAll(() => {
    server.closeAllConnections();
    server.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('H.264/AAC dikirim apa adanya', async () => {
    const path = await run('avc.mp4');
    expect(path).toMatch(/media\.mp4$/);
    expect(codecs(path)).toEqual(['aac', 'h264']);
  }, 60_000);

  it('codec lain diubah ke H.264/AAC', async () => {
    const path = await run('lain.mp4');
    expect(path).toMatch(/whatsapp\.mp4$/);
    expect(codecs(path)).toEqual(['aac', 'h264']);
  }, 60_000);

  it('audio saja menjadi MP3 dengan judul', async () => {
    const dir = mkdtempSync(join(root, 'job-'));
    const { path, title } = await downloadAudio(`${base}/avc.mp4`, 'generic', dir, 20 * 1024 * 1024, AbortSignal.timeout(60_000));
    expect(codecs(path)).toEqual(['mp3']);
    expect(title).toBe('avc');
  }, 60_000);

  it('video yang ditolak filter memberi pesan yang jelas', async () => {
    const dir = mkdtempSync(join(root, 'job-'));
    const job = downloadVideo(`${base}/avc.mp4`, 'generic', dir, 20 * 1024 * 1024, AbortSignal.timeout(60_000), ['--match-filter', 'duration>999']);
    await expect(job).rejects.toThrow(/lebih dari 1 jam/);
  }, 60_000);

  it('file melewati batas ditolak', async () => {
    await expect(run('avc.mp4', 1000)).rejects.toThrow(/kebesaran/);
  }, 60_000);

  it('link mati memberi pesan yang ramah', async () => {
    await expect(run('hilang.mp4')).rejects.toThrow(/belum berhasil/);
  }, 60_000);

  it('timeout mematikan yt-dlp', async () => {
    const started = Date.now();
    await expect(run('lambat.mp4', 1e7, AbortSignal.timeout(4_000))).rejects.toThrow(/kelamaan/);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(spawnSync('pgrep', ['-f', `${base}/lambat.mp4`]).status).toBe(1);
  }, 30_000);
});
