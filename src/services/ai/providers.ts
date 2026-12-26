import type { ProviderConfig } from '../../config/ai.js';

export type ErrorKind = 'transient' | 'rate_limit' | 'quota' | 'auth' | 'model' | 'request' | 'blocked' | 'empty';

export class AiError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiReply {
  text: string;
  tokens: number;
}

export function classify(status: number, body: string): ErrorKind {
  if (status === 401 || status === 403 || /api.?key.{0,20}(not valid|invalid|expired)|invalid.{0,10}api.?key/i.test(body)) return 'auth';
  if (status === 402 || /insufficient.(quota|credits)/i.test(body) || (status === 429 && /per.?day|daily/i.test(body))) return 'quota';
  if (status === 429) return 'rate_limit';
  if (status === 404 || /model.{0,80}(not found|decommissioned|does not exist|not supported)/i.test(body)) return 'model';
  if (status >= 500 || status === 408) return 'transient';
  return 'request';
}

function buildRequest(provider: ProviderConfig, system: string, messages: ChatMessage[]) {
  const { temperature } = provider;
  if (provider.type === 'gemini') {
    return {
      url: `${provider.baseUrl}/models/${encodeURIComponent(provider.model)}:generateContent`,
      headers: { 'x-goog-api-key': provider.apiKey } as Record<string, string>,
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: provider.maxTokens, ...(temperature !== undefined && { temperature }) },
      },
    };
  }
  // gpt-oss di Groq: token "berpikir" memakan jatah jawaban, jadi ditekan serendah mungkin.
  const reasoning = provider.baseUrl.startsWith('https://api.groq.com/') && provider.model.includes('gpt-oss');
  return {
    url: `${provider.baseUrl}/chat/completions`,
    headers: { authorization: `Bearer ${provider.apiKey}` } as Record<string, string>,
    body: {
      model: provider.model,
      messages: [{ role: 'system', content: system }, ...messages],
      [provider.tokenField]: provider.maxTokens,
      ...(temperature !== undefined && { temperature }),
      ...(reasoning && { reasoning_effort: 'low', include_reasoning: false }),
    },
  };
}

interface Payload {
  error?: { code?: unknown; message?: string };
  choices?: { message?: { content?: unknown }; finish_reason?: string }[];
  usage?: { total_tokens?: number; completion_tokens?: number };
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { totalTokenCount?: number };
}

export async function callProvider(
  provider: ProviderConfig,
  system: string,
  messages: ChatMessage[],
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<AiReply> {
  const { url, headers, body } = buildRequest(provider, system, messages);
  // Key tidak boleh ikut ke log walau penyedia memantulkannya di pesan error.
  const safe = (text: string) => text.replaceAll(provider.apiKey, '***').replace(/\s+/g, ' ').slice(0, 300);
  let response: Response;
  let raw: string;
  try {
    response = await request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(provider.timeoutMs)]),
    });
    raw = await response.text();
  } catch (error) {
    throw new AiError('transient', safe(`jaringan atau timeout: ${(error as Error).message}`));
  }

  if (!response.ok) {
    const retryAfter = Number(response.headers.get('retry-after'));
    throw new AiError(classify(response.status, raw), safe(`HTTP ${response.status}: ${raw}`), retryAfter > 0 ? retryAfter * 1000 : undefined);
  }
  let data: Payload;
  try {
    data = JSON.parse(raw) as Payload;
  } catch {
    throw new AiError('empty', 'respons bukan JSON');
  }
  // Sebagian router mengirim 200 dengan objek error di dalamnya.
  if (data.error) throw new AiError(classify(Number(data.error.code) || 500, raw), safe(data.error.message ?? raw));

  let text: string;
  let tokens: number;
  if (provider.type === 'gemini') {
    const candidate = data.candidates?.[0];
    text = (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
    tokens = data.usageMetadata?.totalTokenCount ?? 0;
    if (!text.trim() && (data.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCKLIST/.test(candidate?.finishReason ?? ''))) {
      throw new AiError('blocked', 'ditolak filter keamanan penyedia');
    }
  } else {
    const content = data.choices?.[0]?.message?.content;
    text = typeof content === 'string' ? content : '';
    tokens = data.usage?.total_tokens ?? 0;
  }
  if (!text.trim()) {
    const reason = data.choices?.[0]?.finish_reason ?? data.candidates?.[0]?.finishReason ?? '?';
    const used = data.usage?.completion_tokens ?? '?';
    throw new AiError('empty', `jawaban kosong (finish_reason=${reason}, token keluaran=${used}, batas=${provider.maxTokens})`);
  }
  return { text: text.trim(), tokens };
}
