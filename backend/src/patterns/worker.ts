import { parentPort } from 'node:worker_threads';
import { generatePattern } from './generate.js';
import { ApiError } from '../errors.js';
import { decodeImage, type Parameters } from '../images/validation.js';

parentPort?.once(
  'message',
  async (message: { bytes: Uint8Array; filename: string; parameters?: Parameters }) => {
    try {
      if (!message.parameters) {
        const { info } = await decodeImage(Buffer.from(message.bytes), message.filename);
        parentPort?.postMessage({ info });
        return;
      }
      const result = await generatePattern(
        Buffer.from(message.bytes),
        message.filename,
        message.parameters,
      );
      parentPort?.postMessage({ result });
    } catch (error) {
      parentPort?.postMessage({
        error:
          error instanceof ApiError
            ? { status: error.status, code: error.code, message: error.message }
            : {
                status: 500,
                code: 'PROCESSING_FAILED',
                message: 'Не удалось сформировать схему. Попробуйте ещё раз.',
              },
      });
    }
  },
);
