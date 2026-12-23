import { UserError } from '../utils/errors.js';

const JOB_TIMEOUT_MS = 120_000;

/** Membatasi pekerjaan media: N berjalan bersamaan, satu per pengguna, antrean terbatas. */
export class JobQueue {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly users = new Set<string>();
  private readonly controller = new AbortController();

  constructor(
    private readonly concurrency: number,
    private readonly maxWaiting = 10,
  ) {}

  get running(): number {
    return this.active;
  }

  async run<T>(user: string, job: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.users.has(user)) throw new UserError('Sabar yaa~ punyamu yang tadi masih aku proses 🐱');
    const full = this.active >= this.concurrency;
    if (full && this.waiting.length >= this.maxWaiting) {
      throw new UserError('Antreanku lagi penuh nih~ coba lagi sebentar yaa!');
    }
    this.users.add(user);
    try {
      // Kalau antre, slot diserahkan langsung oleh pekerjaan yang selesai.
      if (full) await new Promise<void>((resolve) => this.waiting.push(resolve));
      else this.active++;
      try {
        this.controller.signal.throwIfAborted();
        return await job(AbortSignal.any([this.controller.signal, AbortSignal.timeout(JOB_TIMEOUT_MS)]));
      } finally {
        const next = this.waiting.shift();
        if (next) next();
        else this.active--;
      }
    } finally {
      this.users.delete(user);
    }
  }

  /** Membatalkan semua pekerjaan (FFmpeg ikut dimatikan). */
  shutdown(): void {
    this.controller.abort();
  }
}
