import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createServer, request, type Server } from 'node:https';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import sharp from 'sharp';
import argon2 from 'argon2';
import { createApp } from '../dist/backend/app.js';
import { createDatabase, migrate } from '../dist/backend/database/index.js';
import { tlsOptions } from '../dist/backend/server.js';

const dbUrl = process.env.TEST_DATABASE_URL;
const password = 'ValidPassword1@';

describe.skipIf(!dbUrl)('HTTPS + PostgreSQL: пользовательские сценарии', () => {
  let admin: Pool;
  let db: Pool;
  let schema: string;
  let directory: string;
  let tls: Awaited<ReturnType<typeof tlsOptions>>;
  let server: Server;
  let app: Awaited<ReturnType<typeof createApp>>;
  let port: number;
  let fixture: Buffer;

  async function start() {
    app = await createApp(db, directory);
    server = createServer(tls, app.app);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    port = (server.address() as { port: number }).port;
  }
  async function stop() {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await app.close();
  }
  beforeAll(async () => {
    admin = new Pool({ connectionString: dbUrl });
    schema = `test_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(dbUrl!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    db = createDatabase(url.href);
    await migrate(db);
    directory = await mkdtemp(join(tmpdir(), 'knitting-integration-'));
    tls = await tlsOptions(directory);
    fixture = await sharp({ create: { width: 20, height: 10, channels: 3, background: '#123456' } })
      .png()
      .toBuffer();
    await start();
  }, 30_000);
  afterAll(async () => {
    if (server?.listening) await stop();
    if (db) await db.end();
    if (admin) {
      if (schema) await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  class Client {
    cookies = new Map<string, string>();
    async call(
      method: string,
      path: string,
      payload?: Buffer | object,
      extra: Record<string, string> = {},
    ) {
      const body =
        payload === undefined
          ? undefined
          : Buffer.isBuffer(payload)
            ? payload
            : Buffer.from(JSON.stringify(payload));
      const headers: Record<string, string> = {
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...extra,
      };
      if (body) {
        headers['Content-Length'] = String(body.length);
        headers['Content-Type'] ??= 'application/json';
      }
      return new Promise<{
        status: number;
        body: Buffer;
        json: () => any;
        headers: import('node:http').IncomingHttpHeaders;
      }>((resolve, reject) => {
        const req = request(
          { hostname: '127.0.0.1', port, path, method, headers, ca: tls.cert },
          (res) => {
            for (const line of res.headers['set-cookie'] ?? []) {
              const [pair] = line.split(';');
              const i = pair.indexOf('=');
              const key = pair.slice(0, i);
              const value = pair.slice(i + 1);
              if (value) this.cookies.set(key, value);
              else this.cookies.delete(key);
            }
            const parts: Buffer[] = [];
            res.on('data', (b) => parts.push(b));
            res.on('end', () => {
              const data = Buffer.concat(parts);
              resolve({
                status: res.statusCode!,
                body: data,
                json: () => JSON.parse(data.toString()),
                headers: res.headers,
              });
            });
          },
        );
        req.on('error', reject);
        req.end(body);
      });
    }
    post(path: string, data?: object) {
      return this.call('POST', path, data);
    }
    get(path: string) {
      return this.call('GET', path);
    }
    async upload(filename = 'Рисунок.PNG', bytes = fixture) {
      const boundary = `boundary_${randomUUID()}`;
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return this.call('POST', '/api/images', body, {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      });
    }
    generate(imageId: string, method = 'intarsia', width = 10, height = 10) {
      return this.post('/api/patterns', {
        image_id: imageId,
        res_width: width,
        res_height: height,
        method_knitting: method,
      });
    }
  }
  let guest: Client;
  let sourceId: string;
  let patternId: string;
  let secondId: string;
  let downloaded: Buffer;
  let userId: string;

  it('HTTPS, русскоязычные ошибки, загрузка с проверкой и ввод параметров', async () => {
    guest = new Client();
    expect((await guest.get('/api/health')).json().status).toBe('ok');
    const page = await guest.get('/');
    expect(page.status).toBe(200);
    expect(page.body.toString()).toContain('Создание схем вязания');
    const opened = await guest.post('/api/workspace');
    expect(opened.status).toBe(201);
    expect(opened.headers['set-cookie']?.[0]).toMatch(/HttpOnly; Secure; SameSite=Strict/i);
    expect((await guest.upload('bad name.png')).json().code).toBe('INIMAGE_004');
    const upload = await guest.upload();
    expect(upload.status).toBe(201);
    sourceId = upload.json().id;
    expect(upload.json().filename).toBe('Рисунок.PNG');
    const invalid = await guest.generate(sourceId, 'intarsia', 9, 10);
    expect(invalid.status).toBe(400);
    expect(invalid.json().code).toBe('INPARAM_001');
    const result = await guest.generate(sourceId);
    expect(result.status).toBe(201);
    patternId = result.json().id;
    expect(result.json().saved).toBe(false);
    const preview = await guest.get(`/api/patterns/${patternId}/preview`);
    expect(preview.status).toBe(200);
    expect(await sharp(preview.body).metadata()).toMatchObject({
      width: 10,
      height: 10,
      format: 'png',
    });
    expect(Number((await db.query('SELECT count(*) FROM patterns')).rows[0].count)).toBe(0);
  });
  it('гость не получает полный PNG или историю через любой маршрут', async () => {
    for (const path of [
      `/api/patterns/${patternId}/download`,
      `/api/history/${patternId}/download`,
      `/api/history/${patternId}/original`,
      `/api/history/${patternId}/preview`,
      '/api/history',
    ])
      expect((await guest.get(path)).status).toBe(401);
    expect((await guest.post(`/api/patterns/${patternId}/download`)).json().code).toBe(
      'AUTH_REQUIRED',
    );
  });
  it('обычная регистрация без попытки скачивания не записывает гостевую схему', async () => {
    const registered = await guest.post('/api/auth/register', { login: 'TestUser123@', password });
    expect(registered.status).toBe(201);
    userId = registered.json().user.id;
    expect(registered.headers['set-cookie']?.[0]).toMatch(/HttpOnly; Secure; SameSite=Strict/i);
    expect((await guest.get('/api/history')).json().items).toEqual([]);
    const download = await guest.post(`/api/patterns/${patternId}/download`);
    expect(download.status).toBe(200);
    downloaded = download.body;
    expect(download.headers['content-disposition']).toContain(
      encodeURIComponent('Рисунок_схема.png'),
    );
    expect(await sharp(downloaded).metadata()).toMatchObject({
      width: 10,
      height: 50,
      format: 'png',
    });
    const again = await guest.post(`/api/patterns/${patternId}/download`);
    expect(again.body.equals(downloaded)).toBe(true);
    expect((await guest.get('/api/history')).json().items).toHaveLength(1);
    const source = await guest.get(`/api/history/${patternId}/original`);
    expect(source.body.equals(fixture)).toBe(true);
  });
  it('сохраняет гостевую схему при входе из скачивания до выбора файла, без дубликатов', async () => {
    const user = new Client();
    const login = 'DownloadUser';
    await user.post('/api/auth/register', { login, password });
    await user.post('/api/auth/logout');
    await user.post('/api/workspace');
    const source = await user.upload();
    const chart = (await user.generate(source.json().id)).json();
    const savePath = '/api/patterns/' + chart.id + '/save';
    expect((await user.post(savePath)).status).toBe(401);
    const body = { login, password, download_pattern_id: chart.id };
    expect((await user.post('/api/auth/login', { ...body, password: 'WrongPass123@' })).status).toBe(401);
    expect((await db.query('SELECT 1 FROM patterns WHERE id=$1', [chart.id])).rowCount).toBe(0);
    const signed = await user.post('/api/auth/login', body);
    expect(signed.json().saved_pattern_id).toBe(chart.id);
    expect((await user.get('/api/history')).json().items).toHaveLength(1);
    expect((await user.post(savePath)).json().saved).toBe(true);
    expect((await user.post(chart.download_url)).status).toBe(200);
    expect((await user.get('/api/history')).json().items).toHaveLength(1);
    expect((await guest.post(savePath)).status).toBe(404);
  });
  it('автоматическое сохранение при входе до формирования, повторное построение с другой техникой', async () => {
    const generated = await guest.generate(sourceId, 'filet', 11, 13);
    expect(generated.status).toBe(201);
    expect(generated.json().saved).toBe(true);
    expect(generated.json().algorithmVersion).toBe('4');
    secondId = generated.json().id;
    const list = (await guest.get('/api/history')).json().items;
    expect(list).toHaveLength(2);
    expect(new Set(list.map((row: any) => row.image_id)).size).toBe(1);
    expect(list.find((row: any) => row.id === secondId)).toMatchObject({
      algorithm_version: '4', method_knitting: 'filet', legend_height: 40,
    });
    expect(list.find((row: any) => row.id === patternId).algorithm_version).toBe('3');
    expect((await guest.get(`/api/history/${patternId}/download`)).body.equals(downloaded)).toBe(
      true,
    );
    const file = await guest.get(`/api/history/${secondId}/download`);
    expect(await sharp(file.body).metadata()).toMatchObject({ width: 11, height: 53 });
  });
  it('уникальность логинов, индивидуальная соль, проверки чужих файлов и CSRF', async () => {
    const other = new Client();
    expect(
      (await other.post('/api/auth/register', { login: 'TestUser123@', password })).status,
    ).toBe(409);
    expect(
      (await other.post('/api/auth/register', { login: 'OtherUser123@', password })).status,
    ).toBe(201);
    const hashes = (await db.query('SELECT password_hash FROM users ORDER BY login')).rows.map(
      (row) => row.password_hash,
    );
    expect(hashes.length).toBeGreaterThanOrEqual(2);
    expect(new Set(hashes).size).toBe(hashes.length);
    for (const hash of hashes) {
      expect(hash).toMatch(/^\$argon2id\$/);
      expect(await argon2.verify(hash, password)).toBe(true);
    }
    expect((await other.get('/api/history')).json().items).toEqual([]);
    for (const suffix of ['', '/original', '/preview', '/download'])
      expect((await other.get(`/api/history/${patternId}${suffix}`)).status).toBe(404);
    expect((await other.get(`/api/patterns/${patternId}/download`)).status).toBe(404);
    expect((await other.post(`/api/patterns/${patternId}/download`)).status).toBe(404);
    expect(
      (await other.call('POST', '/api/auth/logout', undefined, { Origin: 'https://other.example' }))
        .status,
    ).toBe(403);
    expect((await other.get('/api/auth/me')).json().user.login).toBe('OtherUser123@');
  });
  it('допускает длинный логин и сохраняет регистр', async () => {
    const client = new Client();
    const login = 'LongLogin' + 'A1@b'.repeat(1000);
    expect((await client.post('/api/auth/register', { login, password })).status).toBe(201);
    await client.post('/api/auth/logout');
    expect((await client.post('/api/auth/login', { login, password })).status).toBe(200);
    expect((await client.get('/api/auth/me')).json().user.login).toBe(login);
  });
  it('перезагрузка страницы и новое изображение закрывают прежний гостевой результат', async () => {
    const visitor = new Client();
    await visitor.post('/api/workspace');
    const source = await visitor.upload();
    let id = (await visitor.generate(source.json().id)).json().id;
    expect((await visitor.get(`/api/patterns/${id}/preview`)).status).toBe(200);
    const previousCookie = new Map(visitor.cookies);
    await visitor.get('/');
    await visitor.post('/api/workspace');
    expect((await visitor.get(`/api/patterns/${id}/preview`)).status).toBe(404);
    const replay = new Client();
    replay.cookies = previousCookie;
    expect((await replay.get(`/api/patterns/${id}/preview`)).status).toBe(404);
    const newSource = await visitor.upload();
    id = (await visitor.generate(newSource.json().id)).json().id;
    await visitor.upload('next.png');
    expect((await visitor.get(`/api/patterns/${id}/preview`)).status).toBe(404);
    expect((await visitor.generate(newSource.json().id)).status).toBe(400);
  });
  it('многоцветное изображение формируется с полной легендой и доступно для повторной обработки', async () => {
    // Previously, these 1000 colors overflowed the legend at width 10.
    const raw = Buffer.alloc(10 * 100 * 3);
    for (let i = 0; i < 1000; i++) {
      raw.writeUIntBE(i, 3 * i, 3);
    }
    const many = await sharp(raw, { raw: { width: 10, height: 100, channels: 3 } })
      .png()
      .toBuffer();
    const uploaded = await guest.upload('many.png', many);
    expect(uploaded.status).toBe(201);
    const colored = await guest.generate(uploaded.json().id, 'intarsia', 10, 100);
    expect(colored.status).toBe(201);
    expect(colored.json().algorithmVersion).toBe('3');
    expect(colored.json().legend.length).toBeLessThanOrEqual(32);
    expect(colored.json().legendHeight).toBeLessThanOrEqual(600);
    expect(colored.json().saved).toBe(true);
    expect((await guest.get('/api/history')).json().items).toHaveLength(3);
    expect((await guest.get(`/api/history/${patternId}/download`)).body.equals(downloaded)).toBe(true);
    const success = await guest.generate(uploaded.json().id, 'filet', 10, 100);
    expect(success.status).toBe(201);
    expect(success.json().legendHeight).toBe(40);
    expect((await guest.get('/api/history')).json().items).toHaveLength(4);
  });
  it('ошибка операции PostgreSQL откатывает новые записи и не меняет старые изображения', async () => {
    await db.query(
      `CREATE FUNCTION fail_pattern() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test failure'; END; $$`,
    );
    await db.query(
      'CREATE TRIGGER failure BEFORE INSERT ON patterns FOR EACH ROW EXECUTE FUNCTION fail_pattern()',
    );
    try {
      const uploaded = await guest.upload('rollback.png');
      expect(uploaded.status).toBe(201);
      const failed = await guest.generate(uploaded.json().id);
      expect(failed.status).toBe(500);
      expect(
        (await db.query('SELECT 1 FROM images WHERE id=$1', [uploaded.json().id])).rowCount,
      ).toBe(0);
      expect((await guest.get(`/api/history/${patternId}/download`)).body.equals(downloaded)).toBe(
        true,
      );
      expect((await guest.get('/api/history')).json().items).toHaveLength(4);
    } finally {
      await db.query('DROP TRIGGER failure ON patterns');
      await db.query('DROP FUNCTION fail_pattern()');
    }
    expect((await guest.get('/api/health')).status).toBe(200);
  });
  it('показывает копию до записи, сохраняет её при сбое БД и повторяет только запись', async () => {
    const visitor = new Client();
    await visitor.post('/api/auth/register', { login: 'RetrySaveUser', password });
    await visitor.post('/api/workspace');
    const image = (await visitor.upload()).json();
    const create = async () => (await visitor.post('/api/patterns', {
      image_id: image.id, res_width: 12, res_height: 12,
      method_knitting: 'intarsia', preview_first: true,
    })).json();
    const result = await create();
    expect(result).toMatchObject({ saved: false, save_pending: true });
    const preview = await visitor.get(result.preview_url);
    expect(preview.status).toBe(200);
    expect((await visitor.get('/api/history')).json().items).toHaveLength(0);
    const path = '/api/patterns/' + result.id + '/save';
    await db.query('ALTER TABLE patterns ADD CONSTRAINT reject_new CHECK (false) NOT VALID');
    try {
      expect((await visitor.post(path)).status).toBe(500);
      expect((await visitor.get(result.preview_url)).body.equals(preview.body)).toBe(true);
      expect((await db.query('SELECT 1 FROM images WHERE id=$1', [image.id])).rowCount).toBe(0);
    } finally {
      await db.query('ALTER TABLE patterns DROP CONSTRAINT reject_new');
    }
    expect((await visitor.post(path)).json().saved).toBe(true);
    expect((await visitor.get('/api/history')).json().items).toHaveLength(1);
    const second = await create();
    await visitor.call('DELETE', '/api/workspace');
    expect((await visitor.get(second.preview_url)).status).toBe(404);
    expect((await visitor.get('/api/history')).json().items).toHaveLength(2);
  });
  it('перезапуск сервера сохраняет учётную запись, историю, файлы и авторизованную сессию', async () => {
    await stop();
    await migrate(db);
    await start();
    expect((await guest.get('/api/auth/me')).json().user.id).toBe(userId);
    expect((await guest.get('/api/history')).json().items).toHaveLength(4);
    expect((await guest.get(`/api/history/${patternId}/download`)).body.equals(downloaded)).toBe(
      true,
    );
    expect((await guest.get(`/api/patterns/${secondId}/preview`)).status).toBe(404);
  });
  it('выход отзывает старый токен, повторный вход восстанавливает личную историю', async () => {
    const sessionCookies = new Map(guest.cookies);
    expect((await guest.post('/api/auth/logout')).status).toBe(200);
    expect((await guest.get('/api/auth/me')).json().user).toBeNull();
    const replay = new Client();
    replay.cookies = sessionCookies;
    expect((await replay.get('/api/history')).status).toBe(401);
    expect(
      (await guest.post('/api/auth/login', { login: 'TestUser123@', password: 'WrongPass1@' }))
        .status,
    ).toBe(401);
    expect((await guest.post('/api/auth/login', { login: 'TestUser123@', password })).status).toBe(
      200,
    );
    expect((await guest.get('/api/history')).json().items).toHaveLength(4);
    await guest.post('/api/auth/logout');
    await guest.post('/api/workspace');
    const upload = await guest.upload();
    expect((await guest.generate(upload.json().id)).json().saved).toBe(false);
  });
  it('отдаёт собранные ресурсы React, но не исходный код и приватные файлы', async () => {
    const visitor = new Client();
    const page = await visitor.get('/');
    expect(page.status).toBe(200);
    const html = page.body.toString();
    expect(html).toContain('id="root"');
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
    const style = /href="(\/assets\/[^"]+\.css)"/.exec(html)?.[1];
    expect(script).toBeDefined();
    expect(style).toBeDefined();
    const js = await visitor.get(script!);
    const css = await visitor.get(style!);
    expect(js.status).toBe(200);
    expect(js.headers['content-type']).toMatch(/javascript/);
    expect(css.status).toBe(200);
    expect(css.headers['content-type']).toMatch(/text\/css/);
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    for (const path of ['/frontend/src/App.tsx', '/.env', '/data/permanent/a.png']) {
      expect((await visitor.get(path)).status).toBe(404);
    }
  });
});
