import { startBot } from './core/bot.js';

startBot().catch((error: unknown) => {
  console.error('ATRIA gagal start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
