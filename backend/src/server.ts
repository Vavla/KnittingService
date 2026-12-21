import { createServer } from 'node:https';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import selfsigned from 'selfsigned';
import { createApp } from './app.js';
import { createDatabase, migrate } from './database/index.js';

export async function tlsOptions(directory: string, production = false) {
  const keyPath = process.env.TLS_KEY_PATH;
  const certPath = process.env.TLS_CERT_PATH;
  if (keyPath && certPath) return { key: await readFile(keyPath), cert: await readFile(certPath) };
  if (production || keyPath || certPath) throw new Error('Укажите TLS_KEY_PATH и TLS_CERT_PATH.');
  const tlsDirectory = join(directory, 'tls');
  await mkdir(tlsDirectory, { recursive: true });
  const keyFile = join(tlsDirectory, 'localhost-key.pem');
  const certFile = join(tlsDirectory, 'localhost-cert.pem');
  try {
    return { key: await readFile(keyFile), cert: await readFile(certFile) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
    algorithm: 'sha256',
    keySize: 2048,
  });
  await writeFile(keyFile, pems.private, { mode: 0o600 });
  await writeFile(certFile, pems.cert);
  return { key: pems.private, cert: pems.cert };
}

async function main(): Promise<void> {
  const production = process.env.NODE_ENV === 'production';
  const connection =
    process.env.DATABASE_URL ??
    (production ? '' : 'postgresql://knitting:knitting_dev@localhost:5432/knitting');
  if (!connection) throw new Error('Укажите DATABASE_URL.');
  const dataDirectory = resolve(process.env.DATA_DIR ?? 'data');
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Некорректный PORT.');
  const host = process.env.HOST ?? '127.0.0.1';
  if (
    !production &&
    !process.env.TLS_CERT_PATH &&
    !['127.0.0.1', 'localhost', '::1'].includes(host)
  ) {
    throw new Error(
      'Локальный самоподписанный сертификат допускается только для разработки на localhost.',
    );
  }
  const database = createDatabase(connection);
  try {
    await migrate(database);
    const tls = await tlsOptions(dataDirectory, production);
    const { app, close } = await createApp(database, dataDirectory);
    const server = createServer(tls, app);
    server.listen(port, host, () => console.log(`Сервис запущен: https://${host}:${port}`));
    server.once('error', async (error) => {
      console.error(error.message);
      await close();
      await database.end();
      process.exitCode = 1;
    });
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      server.close(async () => {
        await close();
        await database.end();
      });
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } catch (error) {
    await database.end();
    throw error;
  }
}

// The exported certificate helper is also used by integration tests.
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error('Не удалось запустить сервер:', error.message);
    process.exitCode = 1;
  });
}
