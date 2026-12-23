import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import type { Pool } from 'pg';
import { ApiError } from './errors.js';
import { AuthService, AUTH_COOKIE, SESSION_SECONDS, type User } from './auth/service.js';
import {
  correctFilename,
  decodeImage,
  MAX_INPUT_BYTES,
  outputFilename,
  validateParameters,
} from './images/validation.js';
import { PatternService } from './patterns/service.js';
import { FileStorage } from './storage/files.js';
import { Workspaces, WORKSPACE_COOKIE, type Pattern, type Workspace } from './storage/workspace.js';
import { HistoryService } from './history/service.js';

function cookie(req: Request, name: string): string | undefined {
  const value = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  return value && /^[0-9a-f]{64}$/.test(value) ? value : undefined;
}
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict' as const, path: '/' };

// A tab identifies its own HttpOnly cookie. The public id alone grants no access.
function workspaceCookie(req: Request): string {
  const id = req.get('X-Workspace-Id');
  if (id === undefined) return WORKSPACE_COOKIE;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))
    throw new ApiError(400, 'INVALID_WORKSPACE', 'Некорректный идентификатор сеанса страницы.');
  return `${WORKSPACE_COOKIE}_${id}`;
}
function requiredUser(user: User | null): User {
  if (!user)
    throw new ApiError(
      401,
      'AUTH_REQUIRED',
      'Для этого действия войдите в учётную запись или зарегистрируйтесь.',
    );
  return user;
}
function currentPattern(workspace: Workspace, id: string): Pattern {
  if (!workspace.pattern || workspace.pattern.id !== id)
    throw new ApiError(404, 'NOT_FOUND', 'Схема не найдена в текущем сеансе.');
  return workspace.pattern;
}
function patternResponse(pattern: Pattern) {
  const { key, previewKey, ...data } = pattern;
  return {
    ...data,
    preview_url: `/api/patterns/${pattern.id}/preview`,
    download_url: `/api/patterns/${pattern.id}/download`,
    message: pattern.saved
      ? 'Схема сформирована и сохранена в истории.'
      : 'Схема сформирована и доступна для предварительного просмотра.',
  };
}
function output(res: Response, data: Buffer, filename: string): void {
  res.attachment(filename).type('png').send(data);
}

export async function createApp(pool: Pool, dataDirectory: string) {
  const auth = new AuthService(pool);
  const permanent = new FileStorage(join(dataDirectory, 'permanent'));
  await permanent.initialize();
  const workspaces = await Workspaces.create(dataDirectory);
  const history = new HistoryService(pool, permanent);
  const patterns = new PatternService();
  const app = express();
  app.disable('x-powered-by');
  const upload = multer({
    storage: multer.memoryStorage(),
    preservePath: true,
    limits: { fileSize: MAX_INPUT_BYTES, files: 1, fields: 0, parts: 2 },
  });

  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.get('Origin');
      if (
        req.get('Sec-Fetch-Site') === 'cross-site' ||
        (origin && origin !== `https://${req.get('Host')}`)
      ) {
        return next(new ApiError(403, 'ORIGIN_DENIED', 'Запрос с другого сайта отклонён.'));
      }
    }
    next();
  });
  app.use(express.json({ limit: '128kb' }));

  async function actor(req: Request): Promise<User | null> {
    return auth.current(cookie(req, AUTH_COOKIE));
  }
  function workspaceToken(req: Request): string | undefined {
    return cookie(req, workspaceCookie(req));
  }

  app.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', message: 'Сервер работает.' });
  });
  app.get('/api/auth/me', async (req, res) => {
    res.json({ user: await actor(req) });
  });
  async function authenticate(req: Request, res: Response, action: 'register' | 'login') {
    const token = workspaceToken(req);
    const result = await auth[action](req.body, cookie(req, AUTH_COOKIE));
    let workspace_reset = false;
    if (token || req.get('X-Workspace-Id')) {
      try {
        workspaces.get(token, result.user.id);
      } catch (error) {
        if (error instanceof ApiError) {
          await workspaces.invalidate(token);
          res.clearCookie(workspaceCookie(req), cookieOptions);
          workspace_reset = true;
        } else throw error;
      }
    }
    res.cookie(AUTH_COOKIE, result.token, { ...cookieOptions, maxAge: SESSION_SECONDS * 1000 });
    // ACCF_010: the login was triggered by the guest's download request.
    // A storage failure must not turn a completed registration into a failed one.
    const requested = req.body.download_pattern_id;
    let saved_pattern_id: string | undefined;
    let save_error: string | undefined;
    if (!workspace_reset && typeof requested === 'string') {
      try {
        saved_pattern_id = (await persistCurrent(req, result.user.id, requested)).id;
      } catch (error) {
        save_error = error instanceof ApiError ? error.message : 'Не удалось сохранить схему в истории.';
      }
    }
    res
      .status(action === 'register' ? 201 : 200)
      .json({
        user: result.user,
        workspace_reset,
        saved_pattern_id,
        save_error,
        message: action === 'register' ? 'Учётная запись создана.' : 'Вход выполнен.',
      });
  }
  app.post('/api/auth/register', (req, res) => authenticate(req, res, 'register'));
  app.post('/api/auth/login', (req, res) => authenticate(req, res, 'login'));
  app.post('/api/auth/logout', async (req, res) => {
    await auth.logout(cookie(req, AUTH_COOKIE));
    await workspaces.invalidate(workspaceToken(req));
    res.clearCookie(AUTH_COOKIE, cookieOptions).clearCookie(workspaceCookie(req), cookieOptions);
    res.json({ message: 'Вы вышли из учётной записи.' });
  });

  // Legacy API clients continue to use a single cookie. A new browser tab
  // never invalidates another tab, even when both open at the same time.
  app.post('/api/workspace', async (req, res) => {
    const user = await actor(req);
    const scoped = req.body?.scope === 'page';
    const previous = scoped && !req.get('X-Workspace-Id') ? undefined : workspaceToken(req);
    const { token, id } = await workspaces.open(previous, user?.id ?? null);
    if (previous && scoped) res.clearCookie(workspaceCookie(req), cookieOptions);
    const name = scoped ? `${WORKSPACE_COOKIE}_${id}` : WORKSPACE_COOKIE;
    res.cookie(name, token, cookieOptions).status(201).json({ id });
  });
  app.delete('/api/workspace', async (req, res) => {
    await workspaces.invalidate(workspaceToken(req));
    res.clearCookie(workspaceCookie(req), cookieOptions).sendStatus(204);
  });

  app.post('/api/images', upload.single('image'), async (req, res) => {
    const user = await actor(req);
    const file = req.file;
    if (!file)
      throw new ApiError(400, 'INIMAGE_001', 'Выберите исходное изображение JPEG или PNG.');
    const filename = correctFilename(file.originalname);
    await workspaces.run(workspaceToken(req), user?.id ?? null, async (workspace) => {
      const { info } = await decodeImage(file.buffer, filename);
      workspaces.assertActive(workspace);
      const id = randomUUID();
      const key = `${workspace.directory}/${id}.${info.extension}`;
      await workspaces.files.write(key, file.buffer);
      if (user) workspace.owner = user.id;
      await workspaces.replaceImage(workspace, { ...info, id, key });
      res.status(201).json({ ...info, id, message: 'Изображение загружено и прошло проверку.' });
    });
  });

  app.post('/api/patterns', async (req, res) => {
    const user = await actor(req);
    const parameters = validateParameters(req.body);
    await workspaces.run(workspaceToken(req), user?.id ?? null, async (workspace) => {
      const source = workspace.image;
      if (!source || req.body.image_id !== source.id)
        throw new ApiError(400, 'IMAGE_REQUIRED', 'Сначала загрузите исходное изображение.');
      const generated = await patterns.generate(
        await workspaces.files.read(source.key),
        source.filename,
        parameters,
      );
      workspaces.assertActive(workspace);
      const { png, preview, ...metadata } = generated;
      const id = randomUUID();
      const pattern: Pattern = {
        ...parameters,
        ...metadata,
        id,
        imageId: source.id,
        filename: outputFilename(source.filename),
        key: `${workspace.directory}/${id}.png`,
        previewKey: `${workspace.directory}/${id}-preview.png`,
        saved: false,
      };
      const previewFirst = !!user && req.body.preview_first === true;
      try {
        await workspaces.files.write(pattern.key, png);
        await workspaces.files.write(pattern.previewKey, preview);
        // Clients without an interactive preview still receive a synchronous save.
        if (user && !previewFirst) await history.persist(user.id, workspace, source, pattern, workspaces);
        await workspaces.replacePattern(workspace, pattern);
        if (user && previewFirst) {
          workspace.owner = user.id;
          workspaces.scheduleSave(workspace, () =>
            history.persist(user.id, workspace, source, pattern, workspaces),
          );
        }
      } catch (error) {
        if (workspace.pattern?.id !== pattern.id)
          await workspaces.removePattern(pattern).catch(() => undefined);
        throw error;
      }
      res.status(201).json({ ...patternResponse(pattern), save_pending: previewFirst });
    });
  });
  app.get('/api/patterns/:id/preview', async (req, res) => {
    const user = await actor(req);
    await workspaces.run(workspaceToken(req), user?.id ?? null, async (workspace) => {
      const pattern = currentPattern(workspace, req.params.id);
      res.type('png').send(await workspaces.files.read(pattern.previewKey));
    }, 'preview');
  });

  async function persistCurrent(req: Request, userId: string, id: string) {
    return workspaces.run(workspaceToken(req), userId, async (workspace) => {
      const pattern = currentPattern(workspace, id);
      const source = workspace.image;
      if (!source || source.id !== pattern.imageId)
        throw new ApiError(404, 'NOT_FOUND', 'Исходное изображение не найдено.');
      if (!pattern.saved) {
        workspace.owner = userId;
        await history.persist(userId, workspace, source, pattern, workspaces);
      }
      return pattern;
    });
  }

  app.post('/api/patterns/:id/save', async (req, res) => {
    const user = requiredUser(await actor(req));
    const pattern = await persistCurrent(req, user.id, req.params.id);
    res.json(patternResponse(pattern));
  });

  // Full download: authorization and ownership are always checked on the server.
  async function savedDownload(userId: string, id: string, res: Response) {
    const entry = await history.get(userId, id);
    output(res, await permanent.read(entry.file_path), entry.filename);
  }
  app.get('/api/patterns/:id/download', async (req, res) => {
    const user = requiredUser(await actor(req));
    await savedDownload(user.id, req.params.id, res);
  });
  app.post('/api/patterns/:id/download', async (req, res) => {
    const user = requiredUser(await actor(req));
    try {
      await savedDownload(user.id, req.params.id, res);
      return;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
    }
    const pattern = await persistCurrent(req, user.id, req.params.id);
    await savedDownload(user.id, pattern.id, res);
  });

  app.get('/api/history', async (req, res) => {
    const user = requiredUser(await actor(req));
    res.json({ items: await history.list(user.id) });
  });
  app.get('/api/history/:id', async (req, res) => {
    const user = requiredUser(await actor(req));
    res.json(await history.detail(user.id, req.params.id));
  });
  app.get('/api/history/:id/original', async (req, res) => {
    const user = requiredUser(await actor(req));
    const entry = await history.get(user.id, req.params.id);
    const mime = entry.original_filename.toLowerCase().endsWith('.png')
      ? 'image/png'
      : 'image/jpeg';
    res.type(mime).send(await permanent.read(entry.original_path));
  });
  app.get('/api/history/:id/preview', async (req, res) => {
    const user = requiredUser(await actor(req));
    const entry = await history.get(user.id, req.params.id);
    res.type('png').send(await permanent.read(entry.preview_path));
  });
  app.get('/api/history/:id/download', async (req, res) => {
    const user = requiredUser(await actor(req));
    await savedDownload(user.id, req.params.id, res);
  });

  app.get('/', async (req, res) => {
    await workspaces.invalidate(cookie(req, WORKSPACE_COOKIE));
    res.clearCookie(WORKSPACE_COOKIE, cookieOptions);
    res.sendFile(resolve('dist/frontend/index.html'));
  });
  // Vite assets are public; source files, credentials and user data are never served.
  app.use(
    '/assets',
    express.static(resolve('dist/frontend/assets'), {
      dotfiles: 'deny',
      index: false,
      immutable: true,
      maxAge: '1y',
    }),
  );
  app.use((_req, res) =>
    res.status(404).json({ code: 'NOT_FOUND', message: 'Запрошенный ресурс не найден.' }),
  );
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof ApiError)
      return res.status(error.status).json({ code: error.code, message: error.message });
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE')
        return res
          .status(413)
          .json({
            code: 'INIMAGE_002',
            message: 'Размер файла должен быть менее 20 000 000 байт.',
          });
      return res
        .status(400)
        .json({ code: 'UPLOAD_ERROR', message: 'Загрузите один файл изображения.' });
    }
    const status = (error as { status?: number }).status;
    if (status === 400 || status === 413)
      return res
        .status(status)
        .json({
          code: 'INVALID_REQUEST',
          message: 'Запрос содержит некорректные данные или превышает допустимый размер.',
        });
    console.error('Ошибка обработки запроса:', error);
    return res
      .status(500)
      .json({
        code: 'SERVER_ERROR',
        message: 'Не удалось выполнить операцию. Попробуйте ещё раз.',
      });
  });
  return { app, close: () => workspaces.close() };
}
