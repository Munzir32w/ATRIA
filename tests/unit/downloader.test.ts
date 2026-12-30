import { describe, expect, it, vi } from 'vitest';
import { youtube } from '../../src/services/downloader/YoutubeDownloader.js';
import { ytdlpArgs } from '../../src/services/downloader/DownloaderManager.js';
import { findUrl, resolveShareLink, validateUrl } from '../../src/services/downloader/DownloadValidator.js';
import { facebook } from '../../src/services/downloader/FacebookDownloader.js';
import { instagram } from '../../src/services/downloader/InstagramDownloader.js';
import { tiktok } from '../../src/services/downloader/TikTokDownloader.js';

const signal = new AbortController().signal;
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

describe('validasi link', () => {
  it('menerima link platform yang benar', () => {
    for (const [downloader, url] of [
      [tiktok, 'https://vt.tiktok.com/ZSabc/'],
      [tiktok, 'https://www.tiktok.com/@u/video/1'],
      [facebook, 'https://www.facebook.com/watch/?v=1'],
      [facebook, 'https://fb.watch/abc/'],
      [instagram, 'https://www.instagram.com/reel/abc/?igsh=x'],
    ] as const) {
      expect(validateUrl(url, downloader).href).toBe(url);
    }
    expect(validateUrl('http://tiktok.com/x', tiktok).protocol).toBe('https:');
    expect(findUrl('Cek ini https://vt.tiktok.com/ZSabc/ keren')).toBe('https://vt.tiktok.com/ZSabc/');
  });

  it('menolak internal, host tiruan, platform lain, kredensial, port, dan skema lain', () => {
    for (const url of [
      'http://localhost/x',
      'http://127.0.0.1/x',
      'http://[::1]/x',
      'http://169.254.169.254/latest',
      'file:///etc/passwd',
      'https://tiktok.com.evil.com/x',
      'https://eviltiktok.com/x',
      'https://www.instagram.com/reel/a',
      'https://user:pw@tiktok.com/x',
      'https://tiktok.com:8080/x',
      'bukan link',
    ]) {
      expect(() => validateUrl(url, tiktok), url).toThrow(/bukan link TikTok/);
    }
  });

  it('mengikuti link bagikan hanya di dalam platform', async () => {
    const request = vi.fn(async () => redirect('https://www.facebook.com/reel/123'));
    const url = await resolveShareLink(new URL('https://www.facebook.com/share/r/x/'), facebook, signal, request);
    expect(url.href).toBe('https://www.facebook.com/reel/123');
    expect(request).toHaveBeenCalledOnce();
  });

  it('tidak pernah menghubungi tujuan redirect di luar platform', async () => {
    const request = vi.fn(async () => redirect('http://127.0.0.1:8080/admin'));
    await expect(resolveShareLink(new URL('https://fb.watch/x/'), facebook, signal, request)).rejects.toThrow(/bukan link/);
    expect(request).toHaveBeenCalledOnce();
  });

  it('menjelaskan login wajib, link buntu, dan redirect berputar', async () => {
    const share = new URL('https://www.instagram.com/share/reel/x');
    const login = async () => redirect('/accounts/login/?next=x');
    await expect(resolveShareLink(share, instagram, signal, login)).rejects.toThrow(/login/);
    const dead = async () => new Response('ok');
    await expect(resolveShareLink(share, instagram, signal, dead)).rejects.toThrow(/link asli/);
    const loop = vi.fn(async () => redirect('/share/reel/y'));
    await expect(resolveShareLink(share, instagram, signal, loop)).rejects.toThrow(/link asli/);
    expect(loop).toHaveBeenCalledTimes(5);
  });

  it('URL tidak bisa menjadi opsi yt-dlp dan extractor dibatasi', () => {
    const args = ytdlpArgs('--exec=rm', tiktok.extractors, '/tmp/x', 1024 * 1024);
    expect(args.slice(-2)).toEqual(['--', '--exec=rm']);
    expect(args[args.indexOf('--use-extractors') + 1]).toBe('TikTok,vm\\.tiktok');
    expect(args).toContain('--ignore-config');
  });
});

describe('YouTube', () => {
  it('menerima link video, shorts, dan youtu.be; menolak domain lain', () => {
    for (const ok of ['https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://music.youtube.com/watch?v=a']) {
      expect(validateUrl(ok, youtube).protocol).toBe('https:');
    }
    for (const bad of ['https://youtube.com.jahat.example/a', 'https://example.com/youtu.be']) expect(() => validateUrl(bad, youtube)).toThrow();
  });

  it('memakai Node sebagai mesin JavaScript dan menolak siaran langsung; URL tetap paling akhir', () => {
    const args = ytdlpArgs('--exec=rm', youtube.extractors, '/tmp/x', 1024, youtube.args, true);
    expect(args[args.indexOf('--js-runtimes') + 1]).toBe(`node:${process.execPath}`);
    expect(args[args.indexOf('--match-filter') + 1]).toContain('!is_live');
    expect(args).not.toContain('--merge-output-format');
    expect(args.slice(-2)).toEqual(['--', '--exec=rm']);
  });
});
