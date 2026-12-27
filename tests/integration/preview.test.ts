// Halaman, gambar, dan upload dipalsukan. FFmpeg dan penyusunan pesan Baileys asli.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateWAMessageContent } from 'baileys';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createLinkPreview } from '../../src/services/preview/index.js';

const LINK = 'https://github.com/Munzir32w/ATRIA.git';
const PAGE = `<meta property="og:title" content="GitHub - A &amp; B" />
<meta property="og:image" content="https://img.example/og.png" />
<meta property="og:url" content="https://github.com/Munzir32w/ATRIA" />`;
const root = mkdtempSync(join(tmpdir(), 'atria-preview-'));
const temp = join(root, 'temp');
const upload = async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/thumb' });
const make = (request: typeof fetch) => createLinkPreview({ upload, tempDir: temp, logger: pino({ level: 'silent' }), request });

describe.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('pratinjau link', () => {
  let image: Buffer;
  beforeAll(() => {
    const path = join(root, 'og.png');
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x640', '-frames:v', '1', path]);
    image = readFileSync(path);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const ok = () =>
    vi.fn(async (url: unknown) => (String(url) === LINK ? new Response(PAGE) : new Response(new Uint8Array(image))));

  it('menyusun judul, gambar kecil, dan gambar besar yang diterima Baileys', async () => {
    const preview = await make(ok() as typeof fetch)(LINK);
    const message = await generateWAMessageContent({ text: `Repo: ${LINK}`, linkPreview: preview }, { upload });
    const text = message.extendedTextMessage!;
    expect(text).toMatchObject({ matchedText: LINK, title: 'GitHub - A & B', thumbnailDirectPath: '/thumb' });
    expect(text.thumbnailWidth).toBe(1200);
    expect(text.thumbnailHeight).toBe(600);
    expect(Buffer.from(text.jpegThumbnail!).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(readdirSync(temp)).toEqual([]);
  });

  it('disimpan sementara, tidak diambil ulang tiap .menu', async () => {
    const request = ok();
    const preview = make(request as typeof fetch);
    await preview(LINK);
    await preview(LINK);
    expect(request).toHaveBeenCalledTimes(2); // halaman + gambar, sekali saja
  });

  it('link hasil game: entitas numerik didekode, gambar dari domain lain ditolak, cache dibatasi', async () => {
    const site = 'https://atria-play.hatchable.site';
    const request = vi.fn(async (url: unknown) => {
      const link = String(url);
      if (link.includes('/result/')) {
        const host = link.endsWith('jahat') ? 'https://lain.example' : site;
        return new Response(`<meta property="og:title" content="Ikan &#38; Pet &#x2728;" />
<meta property="og:image" content="${host}/api/img/1" />`);
      }
      return new Response(new Uint8Array(image));
    });
    const preview = make(request as typeof fetch);
    expect((await preview(`${site}/result/jahat`))?.jpegThumbnail).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
    expect((await preview(`${site}/result/0`))?.title).toBe('Ikan & Pet ✨');
    for (let i = 1; i <= 50; i++) await preview(`${site}/result/${i}`);
    request.mockClear();
    await preview(`${site}/result/50`); // masih di cache
    expect(request).not.toHaveBeenCalled();
    await preview(`${site}/result/0`); // sudah dibuang
    expect(request).toHaveBeenCalled();
  }, 120_000);

  it('tidak pernah menggagalkan pesan', async () => {
    const offline = async () => Promise.reject(new Error('offline'));
    await expect(make(offline as typeof fetch)(LINK)).resolves.toBeNull();
    const noImage = async (url: unknown) => (String(url) === LINK ? new Response(PAGE) : new Response('', { status: 404 }));
    const preview = await make(noImage as typeof fetch)(LINK);
    expect(preview?.title).toBe('GitHub - A & B');
    expect(preview?.jpegThumbnail).toBeUndefined();
  });
});
