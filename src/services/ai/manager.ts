import type { Logger } from 'pino';
import type { ProviderConfig } from '../../config/ai.js';
import type { Database } from '../../database/index.js';
import { AiError, callProvider, type AiReply, type ChatMessage, type ErrorKind } from './providers.js';

export const AI_MODES = ['priority', 'smart', 'manual'] as const;
export type AiMode = (typeof AI_MODES)[number];

export const MAX_ATTEMPTS = 3;
// Jatah token saat mengulang jawaban kosong.
const RETRY_TOKENS = 4096;
// Lama penyedia dilewati setelah gagal.
const COOLDOWN_MS: Record<ErrorKind, number> = {
  rate_limit: 60_000,
  quota: 30 * 60_000,
  auth: 10 * 60_000,
  model: 10 * 60_000,
  transient: 0,
  empty: 0,
  request: 0,
  blocked: 0,
};

interface Stats {
  requests: number;
  failures: number;
  tokens: number;
  latencyMs?: number;
  blockedUntil: number;
  lastError?: ErrorKind;
}

export class AiManager {
  private readonly stats = new Map<string, Stats>();

  constructor(
    readonly providers: ProviderConfig[],
    private readonly db: Database,
    private readonly logger: Logger,
    private readonly request: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {
    for (const { name } of providers) this.stats.set(name, { requests: 0, failures: 0, tokens: 0, blockedUntil: 0 });
  }

  get configured(): boolean {
    return this.providers.length > 0;
  }

  get mode(): AiMode {
    const saved = this.db.getSetting('AI_MODE') as AiMode | undefined;
    return saved && AI_MODES.includes(saved) ? saved : 'priority';
  }

  setMode(mode: AiMode, provider?: string): boolean {
    if (mode === 'manual') {
      if (!this.providers.some((p) => p.name === provider)) return false;
      this.db.setSetting('AI_MANUAL', provider!);
    }
    this.db.setSetting('AI_MODE', mode);
    return true;
  }

  /** Penyedia yang akan dicoba, berurutan. */
  order(): ProviderConfig[] {
    if (this.mode === 'manual') {
      const chosen = this.providers.find((p) => p.name === this.db.getSetting('AI_MANUAL'));
      if (chosen) return [chosen];
    }
    const ready = this.providers.filter((p) => this.stats.get(p.name)!.blockedUntil <= this.now());
    // smart: yang tercepat dulu; yang belum pernah dicoba didahulukan supaya terukur.
    if (this.mode === 'smart') ready.sort((a, b) => (this.stats.get(a.name)!.latencyMs ?? 0) - (this.stats.get(b.name)!.latencyMs ?? 0));
    return ready.slice(0, MAX_ATTEMPTS);
  }

  private async attempt(provider: ProviderConfig, system: string, messages: ChatMessage[], signal: AbortSignal): Promise<AiReply> {
    const stats = this.stats.get(provider.name)!;
    const started = this.now();
    stats.requests++;
    try {
      const reply = await callProvider(provider, system, messages, signal, this.request);
      const took = this.now() - started;
      stats.latencyMs = stats.latencyMs === undefined ? took : Math.round(stats.latencyMs * 0.7 + took * 0.3);
      stats.tokens += reply.tokens;
      stats.blockedUntil = 0;
      stats.lastError = undefined;
      return reply;
    } catch (error) {
      const failure = error instanceof AiError ? error : new AiError('transient', (error as Error).message);
      stats.failures++;
      stats.lastError = failure.kind;
      stats.blockedUntil = this.now() + Math.min(failure.retryAfterMs ?? COOLDOWN_MS[failure.kind], 60 * 60_000);
      this.logger.warn({ provider: provider.name, kind: failure.kind, detail: failure.message }, 'penyedia AI gagal');
      throw failure;
    }
  }

  /** Satu kali per penyedia, paling banyak MAX_ATTEMPTS penyedia. */
  async chat(system: string, messages: ChatMessage[], signal: AbortSignal): Promise<AiReply & { provider: string }> {
    let last = new AiError('rate_limit', 'semua penyedia sedang dalam masa jeda');
    for (const provider of this.order()) {
      try {
        const reply = await this.attempt(provider, system, messages, signal).catch((error: unknown) => {
          // Jawaban kosong sering hanya sesekali atau karena batas token: ulangi sekali dengan jatah lebih besar.
          if ((error as AiError).kind !== 'empty' || signal.aborted) throw error;
          return this.attempt({ ...provider, maxTokens: Math.max(provider.maxTokens, RETRY_TOKENS) }, system, messages, signal);
        });
        return { ...reply, provider: provider.name };
      } catch (error) {
        last = error as AiError;
        // Permintaan ditolak karena isinya: penyedia lain tidak perlu dicoba.
        if (last.kind === 'request' || last.kind === 'blocked' || signal.aborted) break;
      }
    }
    throw last;
  }

  status(): string {
    if (!this.configured) return 'Belum ada API key yang diisi di .env.';
    const rows = this.providers.map((p) => {
      const s = this.stats.get(p.name)!;
      const wait = Math.ceil((s.blockedUntil - this.now()) / 1000);
      const state = wait > 0 ? `jeda ${wait} dtk` : 'siap';
      return `• ${p.name} (${p.model}): ${state}${s.lastError ? `, error terakhir: ${s.lastError}` : ''}`;
    });
    const manual = this.mode === 'manual' ? ` (${this.db.getSetting('AI_MANUAL')})` : '';
    return [`Mode: ${this.mode}${manual}`, ...rows].join('\n');
  }

  usage(): string {
    if (!this.configured) return 'Belum ada API key yang diisi di .env.';
    return [
      'Pemakaian sejak bot menyala:',
      ...this.providers.map((p) => {
        const s = this.stats.get(p.name)!;
        return `• ${p.name}: ${s.requests} permintaan, ${s.failures} gagal, ${s.tokens} token`;
      }),
    ].join('\n');
  }

  /** Mengetes tiap penyedia satu kali, berurutan. */
  async test(): Promise<string> {
    if (!this.configured) return 'Belum ada API key yang diisi di .env.';
    const rows: string[] = [];
    for (const provider of this.providers) {
      try {
        const signal = AbortSignal.timeout(provider.timeoutMs);
        await this.attempt(provider, 'Jawab singkat.', [{ role: 'user', content: 'Balas dengan satu kata: ok' }], signal);
        rows.push(`✅ ${provider.name}`);
      } catch (error) {
        rows.push(`❌ ${provider.name}: ${(error as AiError).kind}`);
      }
    }
    return rows.join('\n');
  }
}
