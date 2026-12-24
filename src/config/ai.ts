export interface ProviderConfig {
  name: string;
  type: 'openai' | 'gemini';
  baseUrl: string;
  apiKey: string;
  model: string;
  priority: number;
  timeoutMs: number;
  maxTokens: number;
  temperature?: number;
  tokenField: 'max_tokens' | 'max_completion_tokens';
}

export const MAX_PROVIDERS = 9;

type Preset = Pick<ProviderConfig, 'type' | 'baseUrl' | 'model'> & Partial<Pick<ProviderConfig, 'tokenField' | 'maxTokens'>>;

const PRESETS: Record<string, Preset> = {
  groq: { type: 'openai', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', tokenField: 'max_completion_tokens' },
  openrouter: { type: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'openrouter/free' },
  gemini: { type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.8-flash', maxTokens: 4096 }, // token "berpikir" ikut dihitung
};

const fail = (message: string) => new Error(`konfigurasi salah. ${message}`);

/**
 * AI_PROVIDERS menentukan daftar dan urutan. Tiap penyedia dibaca dari AI_<NAMA>_*.
 * Penyedia tanpa API key dilewati, jadi satu key saja sudah cukup.
 */
export function parseAiProviders(env: Record<string, string | undefined>): ProviderConfig[] {
  const names = (env.AI_PROVIDERS || 'groq,openrouter,gemini')
    .split(',')
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  if (names.length > MAX_PROVIDERS) throw fail(`AI_PROVIDERS maksimal ${MAX_PROVIDERS} penyedia`);

  const providers = names.flatMap((name, index): ProviderConfig[] => {
    if (!/^[a-z0-9_]+$/.test(name)) throw fail(`nama penyedia "${name}" hanya boleh huruf, angka, dan _`);
    const key = (suffix: string) => `AI_${name.toUpperCase()}_${suffix}`;
    const value = (suffix: string) => env[key(suffix)]?.trim() || undefined;
    const number = (suffix: string, fallback: number, min: number, max: number) => {
      const raw = value(suffix);
      const parsed = raw === undefined ? fallback : Number(raw);
      if (!Number.isFinite(parsed) || parsed < min || parsed > max) throw fail(`${key(suffix)} harus angka ${min}-${max}`);
      return parsed;
    };

    const apiKey = value('API_KEY');
    if (!apiKey || value('ENABLED') === 'false') return [];
    const preset = PRESETS[name];
    const type = value('TYPE') ?? preset?.type ?? 'openai';
    const baseUrl = (value('BASE_URL') ?? preset?.baseUrl)?.replace(/\/+$/, '');
    const model = value('MODEL') ?? preset?.model;
    if (type !== 'openai' && type !== 'gemini') throw fail(`${key('TYPE')} harus "openai" atau "gemini"`);
    if (!baseUrl || !model) throw fail(`${key('BASE_URL')} dan ${key('MODEL')} wajib diisi`);
    // Key tidak boleh lewat HTTP polos, kecuali ke server di mesin sendiri.
    if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/.test(baseUrl)) throw fail(`${key('BASE_URL')} harus https`);

    return [
      {
        name,
        type,
        baseUrl,
        apiKey,
        model,
        priority: number('PRIORITY', index + 1, 0, 100),
        timeoutMs: number('TIMEOUT_MS', 30_000, 1_000, 120_000),
        maxTokens: number('MAX_TOKENS', preset?.maxTokens ?? 2048, 16, 32_000),
        temperature: value('TEMPERATURE') === undefined ? undefined : number('TEMPERATURE', 1, 0, 2),
        tokenField: preset?.tokenField ?? 'max_tokens',
      },
    ];
  });
  return providers.sort((a, b) => a.priority - b.priority);
}
