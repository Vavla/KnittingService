import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, resolve, relative, isAbsolute } from 'node:path';

export class FileStorage {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  async initialize(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }
  path(key: string): string {
    const path = resolve(this.root, key);
    const local = relative(this.root, path);
    if (!local || local.startsWith('..') || isAbsolute(local))
      throw new Error('Недопустимый путь хранилища.');
    return path;
  }
  async write(key: string, data: Buffer): Promise<void> {
    const destination = this.path(key);
    await mkdir(dirname(destination), { recursive: true });
    const temp = `${destination}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, data, { flag: 'wx' });
      await rename(temp, destination);
    } finally {
      await rm(temp, { force: true });
    }
  }
  read(key: string): Promise<Buffer> {
    return readFile(this.path(key));
  }
  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}
