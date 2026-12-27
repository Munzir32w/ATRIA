import { isIP } from 'node:net';
import type { Logger } from 'pino';
import { UserError } from '../../utils/errors.js';

/** Link dari pengguna yang boleh diteruskan ke layanan luar: http(s) ke nama domain publik saja. */
export function publicUrl(raw: string): string {
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  const host = url?.hostname ?? '';
  if (
    !url ||
    raw.length > 2000 ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    !host.includes('.') ||
    isIP(host.replace(/^\[|\]$/g, '')) ||
    /(^|\.)(localhost|local|internal|lan|home|arpa)\.?$/.test(host)
  ) {
    throw new UserError('Kirim link website publik yang valid yaa~ (contoh: https://example.com)');
  }
  return url.href;
}

interface Options {
  request: typeof fetch;
  logger: Logger;
  signal?: AbortSignal;
  init?: RequestInit;
  maxBytes?: number;
  timeoutMs?: number;
}

/** Panggilan layanan luar dengan batas waktu dan ukuran; detail error hanya masuk log. */
export async function fetchBytes(url: string, { request, logger, signal, init, maxBytes = 1024 * 1024, timeoutMs = 20_000 }: Options): Promise<Buffer> {
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await request(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > maxBytes) throw new Error('respons terlalu besar');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch (error) {
    // Hanya nama host: URL lengkap bisa berisi teks pengguna.
    logger.warn({ err: error, host: new URL(url).host }, 'layanan luar gagal');
    throw new UserError('Layanannya lagi tidak bisa dihubungi, coba lagi sebentar yaa~', { cause: error });
  }
}

const WEATHER: [number[], string][] = [
  [[0], 'cerah ☀️'], [[1, 2], 'cerah berawan 🌤️'], [[3], 'berawan ☁️'], [[45, 48], 'berkabut 🌫️'],
  [[51, 53, 55, 56, 57], 'gerimis 🌦️'], [[61, 63, 65, 66, 67, 80, 81, 82], 'hujan 🌧️'],
  [[71, 73, 75, 77, 85, 86], 'salju ❄️'], [[95, 96, 99], 'badai petir ⛈️'],
];
export const weatherText = (code: number) => WEATHER.find(([codes]) => codes.includes(code))?.[1] ?? 'tidak diketahui';

export async function weather(city: string, options: Options): Promise<string> {
  const json = async (url: string) => JSON.parse((await fetchBytes(url, options)).toString()) as Record<string, any>;
  const places = await json(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=id&name=${encodeURIComponent(city)}`);
  const place = places.results?.[0];
  if (!place) throw new UserError('Kotanya tidak ketemu. Coba nama lain yaa~');
  const data = await json(
    `https://api.open-meteo.com/v1/forecast?latitude=${Number(place.latitude)}&longitude=${Number(place.longitude)}` +
      '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3',
  );
  const { current, daily } = data;
  const days = (daily.time as string[]).map(
    (day, i) =>
      `${day}: ${weatherText(daily.weather_code[i])}, ${daily.temperature_2m_min[i]}–${daily.temperature_2m_max[i]}°C, peluang hujan ${daily.precipitation_probability_max[i] ?? '-'}%`,
  );
  return [
    `📍 ${[place.name, place.admin1, place.country].filter(Boolean).join(', ')}`,
    `Sekarang: ${weatherText(current.weather_code)}, ${current.temperature_2m}°C`,
    `Kelembapan ${current.relative_humidity_2m}% · angin ${current.wind_speed_10m} km/j`,
    '',
    ...days,
    '',
    'Data: Open-Meteo.com',
  ].join('\n');
}
