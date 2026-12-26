// Server HTTP lokal meniru Groq/OpenRouter (format OpenAI) dan Gemini. API asli TIDAK dihubungi.
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseAiProviders } from '../../src/config/ai.js';
import { Database } from '../../src/database/index.js';
import { AiAssistant } from '../../src/services/ai/assistant.js';
import { AiManager } from '../../src/services/ai/manager.js';
import { callProvider } from '../../src/services/ai/providers.js';

type Behave = (response: ServerResponse) => void;
interface Hit {
  name: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: any;
}

const json = (status: number, data: unknown, headers: Record<string, string> = {}): Behave => (res) =>
  void res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(data));
const openai = (text: string) => json(200, { choices: [{ message: { content: text } }], usage: { total_tokens: 7 } });
const gemini = (text: string) =>
  json(200, { candidates: [{ content: { parts: [{ text: 'mikir', thought: true }, { text }] } }], usageMetadata: { totalTokenCount: 9 } });

let behave: Record<string, Behave> = {};
let hits: Hit[] = [];
let logs = '';
let base = '';
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const name = req.url!.split('/')[1]!;
    hits.push({ name, url: req.url!, headers: req.headers, body: JSON.parse(raw) });
    behave[name]!(res);
  });
});

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  hits = [];
  logs = '';
});

function setup(names = ['a', 'b'], extra: Record<string, string> = {}) {
  const env: Record<string, string> = { AI_PROVIDERS: names.join(','), ...extra };
  for (const name of names) {
    const upper = name.toUpperCase();
    Object.assign(env, { [`AI_${upper}_API_KEY`]: `rahasia-${name}`, [`AI_${upper}_BASE_URL`]: `${base}/${name}`, [`AI_${upper}_MODEL`]: `model-${name}` });
  }
  let clock = Date.parse('2026-12-24T00:00:00Z');
  const logger = pino({ level: 'trace' }, { write: (line: string) => void (logs += line) });
  const manager = new AiManager(parseAiProviders(env), new Database(':memory:'), logger, fetch, () => clock);
  const chat = () => manager.chat('sistem', [{ role: 'user', content: 'hai' }], AbortSignal.timeout(20_000));
  return { manager, chat, advance: (ms: number) => (clock += ms) };
}

describe('adapter penyedia', () => {
  it('format OpenAI: Bearer, system di messages, tanpa temperature bawaan', async () => {
    behave = { a: openai(' halo ') };
    await expect(setup(['a']).chat()).resolves.toMatchObject({ text: 'halo', tokens: 7, provider: 'a' });
    expect(hits[0]).toMatchObject({ url: '/a/chat/completions', body: { model: 'model-a', max_tokens: 2048 } });
    expect(hits[0]!.headers.authorization).toBe('Bearer rahasia-a');
    expect(hits[0]!.body.messages).toEqual([{ role: 'system', content: 'sistem' }, { role: 'user', content: 'hai' }]);
    expect(hits[0]!.body).not.toHaveProperty('temperature');
  });

  it('format Gemini: header x-goog-api-key, systemInstruction, bagian "thought" dibuang', async () => {
    behave = { g: gemini('halo') };
    await expect(setup(['g'], { AI_G_TYPE: 'gemini' }).chat()).resolves.toMatchObject({ text: 'halo', tokens: 9 });
    expect(hits[0]!.url).toBe('/g/models/model-g:generateContent');
    expect(hits[0]!.headers['x-goog-api-key']).toBe('rahasia-g');
    expect(hits[0]!.headers.authorization).toBeUndefined();
    expect(hits[0]!.body.systemInstruction.parts[0].text).toBe('sistem');
  });
});

describe('fallback dan error', () => {
  it.each([
    ['key salah', json(401, { error: { message: 'Invalid API Key rahasia-a' } }), 'auth'],
    ['key salah gaya Gemini', json(400, { error: { message: 'API key not valid.' } }), 'auth'],
    ['rate limit', json(429, { error: { message: 'rate limit' } }), 'rate_limit'],
    ['kuota habis', json(402, { error: { message: 'insufficient credits' } }), 'quota'],
    ['model tidak ada', json(404, { error: { message: 'model not found' } }), 'model'],
    ['server error', json(503, {}), 'transient'],
    ['jawaban kosong', openai(''), 'empty'],
    ['bukan JSON', ((res) => void res.writeHead(200).end('<html>')) as Behave, 'empty'],
    ['error di dalam 200', json(200, { error: { code: 429, message: 'upstream' } }), 'rate_limit'],
  ])('%s: pindah ke penyedia berikutnya', async (_label, failure, kind) => {
    behave = { a: failure, b: openai('dari b') };
    const t = setup();
    await expect(t.chat()).resolves.toMatchObject({ provider: 'b' });
    expect(t.manager.status()).toContain(`error terakhir: ${kind}`);
    expect(logs).toContain(`"kind":"${kind}"`);
    expect(logs).not.toContain('rahasia-a');
  });

  it('timeout: pindah ke penyedia berikutnya', async () => {
    behave = { a: () => {}, b: openai('dari b') };
    await expect(setup(['a', 'b'], { AI_A_TIMEOUT_MS: '1000' }).chat()).resolves.toMatchObject({ provider: 'b' });
  }, 15_000);

  it('rate limit: dilewati selama Retry-After, lalu dipakai lagi', async () => {
    behave = { a: json(429, {}, { 'retry-after': '20' }), b: openai('b') };
    const t = setup();
    await t.chat();
    await t.chat();
    expect(hits.map((h) => h.name)).toEqual(['a', 'b', 'b']);
    t.advance(21_000);
    behave.a = openai('a pulih');
    await expect(t.chat()).resolves.toMatchObject({ provider: 'a' });
  });

  it('paling banyak 3 penyedia, sekali masing-masing; key tidak pernah masuk log', async () => {
    behave = Object.fromEntries(['a', 'b', 'c', 'd'].map((n) => [n, json(500, { detail: `rahasia-${n}` })]));
    await expect(setup(['a', 'b', 'c', 'd']).chat()).rejects.toMatchObject({ kind: 'transient' });
    expect(hits.map((h) => h.name)).toEqual(['a', 'b', 'c']);
    expect(logs).not.toContain('rahasia');
  });

  it('permintaan ditolak karena isinya tidak dilempar ke penyedia lain', async () => {
    behave = { a: json(400, { error: { message: 'context too long' } }), b: openai('b') };
    await expect(setup().chat()).rejects.toMatchObject({ kind: 'request' });
    expect(hits).toHaveLength(1);
  });

  it('semua gagal: pengguna hanya melihat pesan ramah', async () => {
    behave = { a: json(500, { error: { message: 'stacktrace internal' } }), b: json(401, {}) };
    const assistant = new AiAssistant(setup().manager, 'ATRIA');
    const error = await assistant.ask({ key: 'k', sender: 's', text: 'hai' }).catch((e: Error) => e.message);
    expect(error).toContain('tidak bisa menghubungi');
    expect(error).not.toMatch(/stacktrace|401|500|rahasia/);
  });

  it('mode manual memakai satu penyedia, smart memilih yang tercepat', async () => {
    behave = { a: openai('a'), b: openai('b') };
    const t = setup();
    expect(t.manager.setMode('manual', 'tidakada')).toBe(false);
    expect(t.manager.setMode('manual', 'b')).toBe(true);
    await expect(t.chat()).resolves.toMatchObject({ provider: 'b' });
    behave.b = json(500, {});
    await expect(t.chat()).rejects.toThrow();
    t.manager.setMode('priority');
    behave.b = openai('b');
    await expect(t.chat()).resolves.toMatchObject({ provider: 'a' });
    expect(t.manager.setMode('smart')).toBe(true);
    expect(t.manager.order()).toHaveLength(2);
    await expect(t.manager.test()).resolves.toBe('✅ a\n✅ b');
  });
});

describe('jawaban kosong', () => {
  it('diulang sekali di penyedia yang sama dengan jatah token lebih besar', async () => {
    let call = 0;
    behave = { a: (res) => (call++ ? openai('jadi') : openai(''))(res) };
    await expect(setup(['a']).chat()).resolves.toMatchObject({ text: 'jadi' });
    expect(hits.map((h) => h.body.max_tokens)).toEqual([2048, 4096]);
  });

  it('gpt-oss di Groq diminta berpikir singkat', async () => {
    const bodies: any[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    }) as unknown as typeof fetch;
    const [groq] = parseAiProviders({ AI_PROVIDERS: 'groq', AI_GROQ_API_KEY: 'k' });
    await callProvider(groq!, 's', [], AbortSignal.timeout(5000), fake);
    await callProvider({ ...groq!, model: 'llama' }, 's', [], AbortSignal.timeout(5000), fake);
    expect(bodies[0]).toMatchObject({ reasoning_effort: 'low', include_reasoning: false, max_completion_tokens: 2048 });
    expect(bodies[1]).not.toHaveProperty('reasoning_effort');
  });
});
