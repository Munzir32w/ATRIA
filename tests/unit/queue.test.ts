import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { JobQueue } from '../../src/queue/index.js';

describe('antrean media', () => {
  it('membatasi yang berjalan bersamaan', async () => {
    const queue = new JobQueue(2);
    let now = 0;
    let peak = 0;
    const job = async () => {
      peak = Math.max(peak, ++now);
      await sleep(20);
      now--;
    };
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((user) => queue.run(user, job)));
    expect(peak).toBe(2);
    expect(queue.running).toBe(0);
  });
  it('satu pekerjaan per pengguna dan antrean terbatas', async () => {
    const queue = new JobQueue(1, 1);
    const first = queue.run('a', () => sleep(30));
    await expect(queue.run('a', async () => {})).rejects.toThrow(/Sabar/);
    const second = queue.run('b', async () => {});
    await expect(queue.run('c', async () => {})).rejects.toThrow(/penuh/);
    await Promise.all([first, second]);
  });
  it('tetap jalan setelah pekerjaan gagal', async () => {
    const queue = new JobQueue(1);
    await expect(queue.run('a', async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(queue.run('a', async () => 7)).resolves.toBe(7);
  });
  it('shutdown membatalkan pekerjaan yang sedang berjalan', async () => {
    const queue = new JobQueue(1);
    const running = queue.run('a', (signal) => sleep(5_000, undefined, { signal }));
    queue.shutdown();
    await expect(running).rejects.toThrow();
  });
});
