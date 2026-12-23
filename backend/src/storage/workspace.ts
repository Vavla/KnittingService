import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomToken } from '../auth/service.js';
import { ApiError } from '../errors.js';
import type { ImageInfo, Parameters } from '../images/validation.js';
import type { PatternResult } from '../patterns/generate.js';
import { FileStorage } from './files.js';

export const WORKSPACE_COOKIE = 'knitting_workspace';
const IDLE_MS = 24 * 60 * 60 * 1000;
export interface SourceImage extends ImageInfo {
  id: string;
  key: string;
}
export interface Pattern extends Parameters, Omit<PatternResult, 'png' | 'preview'> {
  id: string;
  imageId: string;
  filename: string;
  key: string;
  previewKey: string;
  saved: boolean;
}
export interface Workspace {
  id: string;
  directory: string;
  owner: string | null;
  image?: SourceImage;
  pattern?: Pattern;
  active: boolean;
  busy: boolean;
  touched: number;
  pendingSave?: () => Promise<void>;
}

export class Workspaces {
  private readonly entries = new Map<string, Workspace>();
  private readonly timer: ReturnType<typeof setInterval>;
  private constructor(readonly files: FileStorage) {
    this.timer = setInterval(() => {
      void this.expire().catch(console.error);
    }, 60_000);
    this.timer.unref();
  }
  static async create(dataDirectory: string): Promise<Workspaces> {
    const root = join(dataDirectory, 'temporary');
    await mkdir(root, { recursive: true });
    return new Workspaces(new FileStorage(await mkdtemp(join(root, 'run-'))));
  }
  async open(
    previous: string | undefined,
    owner: string | null,
  ): Promise<{ token: string; id: string }> {
    await this.invalidate(previous);
    const token = randomToken();
    const id = randomUUID();
    const workspace: Workspace = {
      id,
      directory: id,
      owner,
      active: true,
      busy: false,
      touched: Date.now(),
    };
    this.entries.set(token, workspace);
    await mkdir(this.files.path(id), { recursive: true });
    return { token, id };
  }
  get(token: string | undefined, owner: string | null): Workspace {
    const workspace = token ? this.entries.get(token) : undefined;
    if (!workspace || !workspace.active)
      throw new ApiError(
        404,
        'WORKSPACE_EXPIRED',
        'Сеанс работы с изображением завершён. Обновите страницу.',
      );
    if (workspace.owner && workspace.owner !== owner)
      throw new ApiError(
        403,
        'ACCESS_DENIED',
        'Сеанс принадлежит другой учётной записи. Обновите страницу.',
      );
    workspace.touched = Date.now();
    return workspace;
  }
  async run<T>(
    token: string | undefined,
    owner: string | null,
    operation: (workspace: Workspace) => Promise<T>,
    mode: 'preview' | 'update' = 'update',
  ): Promise<T> {
    const workspace = this.get(token, owner);
    if (workspace.busy)
      throw new ApiError(409, 'WORKSPACE_BUSY', 'Дождитесь завершения предыдущей операции.');
    workspace.busy = true;
    try {
      if (mode === 'update' && workspace.pendingSave) await workspace.pendingSave();
      this.assertActive(workspace);
      return await operation(workspace);
    } finally {
      workspace.busy = false;
      if (!workspace.active) await this.removeDirectory(workspace);
    }
  }
  // The UI acknowledges the preview before persisting. A dropped connection
  // or a navigation must not silently lose an authenticated user's chart.
  scheduleSave(workspace: Workspace, save: () => Promise<void>): void {
    let result: Promise<void> | undefined;
    const begin = () => {
      clearTimeout(timer);
      result ??= save().finally(() => { workspace.pendingSave = undefined; });
      return result;
    };
    const timer = setTimeout(() => {
      void begin().catch((error) => console.error('Ошибка автосохранения схемы:', error));
    }, 10_000);
    timer.unref();
    workspace.pendingSave = begin;
  }
  assertActive(workspace: Workspace): void {
    if (!workspace.active)
      throw new ApiError(409, 'WORKSPACE_EXPIRED', 'Сеанс работы с изображением завершён.');
  }
  private async removeDirectory(workspace: Workspace): Promise<void> {
    await rm(this.files.path(workspace.directory), { force: true, recursive: true });
  }
  async invalidate(token?: string): Promise<void> {
    const workspace = token ? this.entries.get(token) : undefined;
    if (!workspace || !token) return;
    this.entries.delete(token);
    if (workspace.pendingSave) {
      await workspace.pendingSave().catch((error) => console.error('Ошибка автосохранения схемы:', error));
    }
    workspace.active = false;
    if (!workspace.busy) await this.removeDirectory(workspace);
  }
  async replaceImage(workspace: Workspace, image: SourceImage): Promise<void> {
    this.assertActive(workspace);
    const oldImage = workspace.image;
    const oldPattern = workspace.pattern;
    workspace.image = image;
    workspace.pattern = undefined;
    if (oldImage) await this.files.remove(oldImage.key);
    if (oldPattern) await this.removePattern(oldPattern);
  }
  async replacePattern(workspace: Workspace, pattern: Pattern): Promise<void> {
    this.assertActive(workspace);
    const previous = workspace.pattern;
    workspace.pattern = pattern;
    if (previous) await this.removePattern(previous);
  }
  async removePattern(pattern: Pattern): Promise<void> {
    await Promise.all([this.files.remove(pattern.key), this.files.remove(pattern.previewKey)]);
  }
  private async expire(): Promise<void> {
    for (const [token, workspace] of this.entries) {
      if (!workspace.busy && Date.now() - workspace.touched > IDLE_MS) await this.invalidate(token);
    }
  }
  async close(): Promise<void> {
    clearInterval(this.timer);
    await Promise.all([...this.entries.keys()].map((token) => this.invalidate(token)));
    await rm(this.files.root, { recursive: true, force: true });
  }
}
