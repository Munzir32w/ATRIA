import { stripMark } from './format.js';

export const EXPRESSIONS = ['happy', 'laughing', 'angry', 'sad', 'confused', 'thinking', 'surprised', 'shy', 'neutral', 'smug'] as const;
export type Expression = (typeof EXPRESSIONS)[number];

export interface VoiceReply {
  answer: string;
  expression: Expression;
}

const toExpression = (value: unknown): Expression => EXPRESSIONS.find((e) => e === String(value).trim().toLowerCase()) ?? 'neutral';

/** Toleran: model gratisan sering membungkus JSON dengan teks, ```, atau memotongnya. */
export function parseVoiceReply(raw: string): VoiceReply {
  const text = stripMark(raw);
  try {
    const data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as { answer?: unknown; expression?: unknown };
    if (typeof data.answer === 'string' && data.answer.trim()) {
      return { answer: data.answer.trim(), expression: toExpression(data.expression) };
    }
  } catch {
    // Lanjut ke bawah.
  }
  const partial = /^(?:```(?:json)?\s*)?\{[^}]*?"answer"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)?.[1];
  const answer = partial?.replaceAll('\\n', '\n').replace(/\\(.)/g, '$1').trim();
  return { answer: answer || text, expression: 'neutral' };
}
