import { parentPort, workerData } from 'node:worker_threads';
import { translateGame } from './engine.js';

translateGame({ ...workerData, onProgress: (progress: unknown) => parentPort!.postMessage({ progress }) }).then(
  (result: unknown) => parentPort!.postMessage({ result }),
  (e: Error) => parentPort!.postMessage({ error: e.message }),
);
