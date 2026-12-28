import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { z } from 'zod';
import { normalizePhone } from '../utils/phone.js';
import { parseAiProviders } from './ai.js';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

type Vars = Record<string, string | undefined>;

const schema = z.object({
  BOT_NAME: z.string().trim().min(1).max(32).default('ATRIA'),
  OWNER_NUMBER: z
    .string()
    .refine((v) => normalizePhone(v) !== null, 'pakai format internasional, contoh 6281234567890')
    .transform((v) => normalizePhone(v)!)
    .optional(),
  PREFIX: z.string().regex(/^[^\sA-Za-z0-9]{1,3}$/, 'harus 1-3 simbol, contoh "."').default('.'),
  SESSION_DIR: z.string().default('./sessions'),
  TEMP_DIR: z.string().default('./temp'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  MAX_FILE_SIZE: z.coerce.number().int().positive().default(16 * 1024 * 1024),
  MAX_DOWNLOAD_SIZE: z.coerce.number().int().positive().default(50 * 1024 * 1024),
  MAX_CONCURRENT_JOBS: z.coerce.number().int().min(1).max(8).default(2),
  TIMEZONE: z
    .string()
    .default('Asia/Jakarta')
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    }, 'zona waktu tidak dikenal'),
  STICKER_SOUND_MAX_KB: z.coerce.number().int().min(200).max(4096).default(2048),
  CLOUDFLARE_ACCOUNT_ID: z.string().trim().regex(/^[a-f0-9]{32}$/i, 'harus 32 karakter heksadesimal').optional(),
  CLOUDFLARE_API_TOKEN: z.string().trim().min(20).max(200).optional(),
  CLOUDFLARE_IMAGE_MODEL: z.string().regex(/^@cf\/[a-z0-9._/-]+$/i).default('@cf/black-forest-labs/flux-1-schnell'),
  RPGM_ACCESS: z.enum(['owner', 'all']).default('owner'),
  RPGM_MAX_FILE_MB: z.coerce.number().int().positive().max(1400).default(200),
  RPGM_TIMEOUT_MIN: z.coerce.number().int().positive().max(720).default(90),
  ATRIA_PLAY_KEY: z.string().trim().min(1).max(200).optional(),
  TTS_PYTHON: z.string().default('./.venv-tts/bin/python'),
  TTS_VOICE: z.string().default('./assets/voice/atria.wav'),
  TTS_MODEL: z.string().default('hf://anak10thn/pocket-tts-indonesian/indonesian_6l.yaml@17257664e384561c957b02ac92edd1a24807f0e5'),
  TTS_EOS_THRESHOLD: z.coerce.number().default(-4),
  TTS_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.3),
  TTS_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
});

export function parseConfig(fileEnv: Vars, processEnv: Vars, overrides: Vars = {}) {
  // Termux sudah mengisi $PREFIX dengan path instalasinya, jadi PREFIX hanya diambil dari .env.
  const raw = { ...fileEnv, ...processEnv, PREFIX: fileEnv.PREFIX, ...overrides };
  const result = schema.safeParse(Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined && v !== '')));
  if (!result.success) {
    throw new Error(`konfigurasi salah. ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  const env = result.data;
  return {
    ai: parseAiProviders(raw),
    atriaPlayKey: env.ATRIA_PLAY_KEY,
    soundStickerLimit: env.STICKER_SOUND_MAX_KB * 1024,
    image:
      env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN
        ? { accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, model: env.CLOUDFLARE_IMAGE_MODEL }
        : undefined,
    rpgm: { access: env.RPGM_ACCESS, maxBytes: env.RPGM_MAX_FILE_MB * 1024 * 1024, timeoutMs: env.RPGM_TIMEOUT_MIN * 60_000 },
    timezone: env.TIMEZONE,
    botName: env.BOT_NAME,
    ownerNumber: env.OWNER_NUMBER,
    prefix: env.PREFIX,
    sessionDir: resolve(ROOT, env.SESSION_DIR),
    tempDir: resolve(ROOT, env.TEMP_DIR),
    logLevel: env.LOG_LEVEL,
    maxFileSize: env.MAX_FILE_SIZE,
    maxConcurrentJobs: env.MAX_CONCURRENT_JOBS,
    maxDownloadSize: env.MAX_DOWNLOAD_SIZE,
    tts: {
      python: resolve(ROOT, env.TTS_PYTHON),
      voice: resolve(ROOT, env.TTS_VOICE),
      model: env.TTS_MODEL,
      eosThreshold: env.TTS_EOS_THRESHOLD,
      temperature: env.TTS_TEMPERATURE,
      timeoutMs: env.TTS_TIMEOUT_MS,
    },
  };
}

export type Config = ReturnType<typeof parseConfig>;

export function loadConfig(overrides: Vars = {}, envFile = resolve(ROOT, '.env')): Config {
  let fileEnv: Vars = {};
  try {
    fileEnv = parse(readFileSync(envFile));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return parseConfig(fileEnv, process.env, overrides);
}
