import { Worker } from 'node:worker_threads';

export interface TranslateOptions {
  input: string;
  output: string;
  cacheDb: string;
  source?: 'auto' | 'ja' | 'en';
  target?: 'id' | 'en' | 'es' | 'fr' | 'de';
  provider?: 'gtx' | 'edge';
  glossary?: Record<string, string>;
  concurrency?: number;
}
export interface Progress { stage: 'baca' | 'terjemah' | 'susun'; done?: number; total?: number }
export interface TranslateResult { total: number; translated: number; failed: number; files: number; long: number; lost: number }

/** Berjalan di worker thread agar bot tetap responsif. */
export function translateRpgm(options: TranslateOptions, onProgress: (p: Progress) => void = () => {}, signal?: AbortSignal): Promise<TranslateResult> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL('./worker.js', import.meta.url), { workerData: options });
    const abort = () => { void worker.terminate(); reject(signal?.reason); };
    signal?.addEventListener('abort', abort, { once: true });
    worker.on('message', (m: { progress?: Progress; result?: TranslateResult; error?: string }) => {
      if (m.progress) onProgress(m.progress);
      else if (m.error) reject(new Error(m.error));
      else if (m.result) resolve(m.result);
    });
    worker.on('error', reject);
    worker.on('exit', (code) => { signal?.removeEventListener('abort', abort); reject(new Error(`Worker berhenti (${code})`)); });
  });
}
