import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

export interface Tts {
  /** Menulis WAV ke `output`; mengembalikan ringkasan untuk log. `voice` mengganti sumber suara bawaan. */
  synthesize(text: string, output: string, signal: AbortSignal, voice?: string): Promise<string | undefined>;
  close(): void;
}

type Worker = ChildProcessByStdio<Writable, Readable, Readable>;

/**
 * pocket-tts lokal lewat scripts/tts_worker.py. Model tidak thread-safe, jadi satu kalimat
 * diproses pada satu waktu. Worker yang macet atau mati dinyalakan ulang di permintaan berikutnya.
 */
export class PocketTts implements Tts {
  private worker?: Worker;
  private waiting?: (error?: Error, info?: string) => void;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly command: string,
    private readonly args: string[],
    private readonly timeoutMs = 120_000,
  ) {}

  synthesize(text: string, output: string, signal: AbortSignal, voice?: string): Promise<string | undefined> {
    const job = this.chain.then(() => this.request(text, output, signal, voice));
    this.chain = job.catch(() => {});
    return job;
  }

  close(): void {
    this.stop(new Error('TTS dimatikan'));
  }

  private request(text: string, output: string, signal: AbortSignal, voice?: string): Promise<string | undefined> {
    signal.throwIfAborted();
    const worker = (this.worker ??= this.start());
    return new Promise((resolve, reject) => {
      const abort = () => this.stop(new Error('TTS kelamaan'));
      const timer = setTimeout(abort, this.timeoutMs);
      signal.addEventListener('abort', abort, { once: true });
      this.waiting = (error, info) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        this.waiting = undefined;
        if (error) reject(error);
        else resolve(info);
      };
      worker.stdin.write(`${JSON.stringify({ text, out: output, voice })}\n`);
    });
  }

  private stop(reason: Error): void {
    this.worker?.kill('SIGKILL');
    this.worker = undefined;
    this.waiting?.(reason);
  }

  private start(): Worker {
    const worker = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let errors = '';
    worker.stderr.on('data', (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)));
    const died = (reason: string) => {
      if (this.worker !== worker) return; // sudah dihentikan sendiri
      this.worker = undefined;
      this.waiting?.(new Error(`worker TTS ${reason}: ${errors.trim()}`));
    };
    worker.on('error', (error) => died(error.message));
    worker.on('close', (code) => died(`berhenti (kode ${code})`));
    worker.stdin.on('error', () => {}); // ditangani oleh 'close'
    createInterface({ input: worker.stdout }).on('line', (line) => {
      try {
        const result = JSON.parse(line) as { ok: boolean; error?: string; info?: string };
        this.waiting?.(result.ok ? undefined : new Error(result.error ?? 'TTS gagal'), result.info);
      } catch {
        // Baris yang bukan JSON bukan jawaban.
      }
    });
    return worker;
  }
}
