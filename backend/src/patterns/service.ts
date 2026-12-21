import { Worker } from 'node:worker_threads';
import { ApiError } from '../errors.js';
import type { Parameters } from '../images/validation.js';
import type { PatternResult } from './generate.js';

// Run image processing separately from HTTP, one job at a time to bound memory usage.
export class PatternService {
  private queue: Promise<unknown> = Promise.resolve();
  generate(bytes: Buffer, filename: string, parameters: Parameters): Promise<PatternResult> {
    const job = this.queue.then(() => this.run(bytes, filename, parameters));
    this.queue = job.catch(() => undefined);
    return job;
  }
  private run(bytes: Buffer, filename: string, parameters: Parameters): Promise<PatternResult> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./worker.js', import.meta.url));
      worker.once('message', (message) => {
        if (message.error)
          reject(new ApiError(message.error.status, message.error.code, message.error.message));
        else
          resolve({
            ...message.result,
            png: Buffer.from(message.result.png),
            preview: Buffer.from(message.result.preview),
          });
        void worker.terminate();
      });
      worker.once('error', () =>
        reject(new ApiError(500, 'PROCESSING_FAILED', 'Не удалось обработать изображение.')),
      );
      worker.once('exit', () =>
        reject(
          new ApiError(
            500,
            'PROCESSING_FAILED',
            'Обработка изображения завершилась без результата.',
          ),
        ),
      );
      worker.postMessage({ bytes, filename, parameters });
    });
  }
}
