import type { Pool } from 'pg';
import { transaction } from '../database/index.js';
import { ApiError } from '../errors.js';
import type { Parameters } from '../images/validation.js';
import { FileStorage } from '../storage/files.js';
import type { Pattern, SourceImage, Workspaces, Workspace } from '../storage/workspace.js';

export interface HistoryEntry extends Parameters {
  id: string;
  image_id: string;
  filename: string;
  original_filename: string;
  original_width: number;
  original_height: number;
  original_size: number;
  legend: string[];
  legend_height: number;
  byte_size: number;
  algorithm_version: string;
  created_at: Date;
}
interface HistoryRecord extends HistoryEntry {
  file_path: string;
  preview_path: string;
  original_path: string;
}
const SELECT_HISTORY = `SELECT p.id,p.image_id,p.filename,p.res_width,p.res_height,p.method_knitting,p.legend,
  p.legend_height,p.byte_size,p.algorithm_version,p.created_at,p.file_path,p.preview_path,
  i.filename AS original_filename,i.width AS original_width,i.height AS original_height,i.byte_size AS original_size,i.file_path AS original_path
  FROM patterns p JOIN images i ON i.id=p.image_id`;

function publicEntry(record: HistoryRecord): HistoryEntry {
  const { file_path, preview_path, original_path, ...entry } = record;
  return entry;
}

export class HistoryService {
  constructor(
    private readonly pool: Pool,
    readonly files: FileStorage,
  ) {}

  async persist(
    userId: string,
    workspace: Workspace,
    source: SourceImage,
    pattern: Pattern,
    workspaces: Workspaces,
  ): Promise<void> {
    workspaces.assertActive(workspace);
    if (workspace.owner && workspace.owner !== userId)
      throw new ApiError(403, 'ACCESS_DENIED', 'Схема принадлежит другой учётной записи.');
    const originalKey = `images/${source.id}.${source.extension}`;
    const patternKey = `patterns/${pattern.id}.png`;
    const previewKey = `previews/${pattern.id}.png`;
    try {
      await transaction(this.pool, async (client) => {
        const account = await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
        if (!account.rowCount)
          throw new ApiError(401, 'AUTH_REQUIRED', 'Войдите в учётную запись.');
        const existing = await client.query(
          'SELECT i.user_id FROM patterns p JOIN images i ON i.id=p.image_id WHERE p.id=$1',
          [pattern.id],
        );
        if (existing.rowCount) {
          if (existing.rows[0].user_id !== userId)
            throw new ApiError(403, 'ACCESS_DENIED', 'Нет доступа к схеме.');
          return;
        }
        const image = await client.query('SELECT user_id FROM images WHERE id=$1', [source.id]);
        if (image.rowCount && image.rows[0].user_id !== userId)
          throw new ApiError(403, 'ACCESS_DENIED', 'Нет доступа к исходному изображению.');
        workspaces.assertActive(workspace);
        // Publish new immutable files before committing their DB references. A failed transaction
        // cannot change any older image or pattern; unreferenced files remain private.
        if (!image.rowCount) {
          await this.files.write(originalKey, await workspaces.files.read(source.key));
          await client.query(
            `INSERT INTO images(id,user_id,filename,file_path,width,height,byte_size)
          VALUES($1,$2,$3,$4,$5,$6,$7)`,
            [
              source.id,
              userId,
              source.filename,
              originalKey,
              source.width,
              source.height,
              source.size,
            ],
          );
        }
        await this.files.write(patternKey, await workspaces.files.read(pattern.key));
        await this.files.write(previewKey, await workspaces.files.read(pattern.previewKey));
        workspaces.assertActive(workspace);
        await client.query(
          `INSERT INTO patterns(id,image_id,res_width,res_height,method_knitting,file_path,preview_path,filename,legend,legend_height,byte_size,algorithm_version)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            pattern.id,
            source.id,
            pattern.res_width,
            pattern.res_height,
            pattern.method_knitting,
            patternKey,
            previewKey,
            pattern.filename,
            pattern.legend,
            pattern.legendHeight,
            pattern.size,
            pattern.algorithmVersion,
          ],
        );
      });
    } catch (error) {
      // Only remove new files if the database confirms that no committed record references them.
      try {
        const savedPattern = await this.pool.query('SELECT 1 FROM patterns WHERE id=$1', [
          pattern.id,
        ]);
        if (!savedPattern.rowCount)
          await Promise.all([this.files.remove(patternKey), this.files.remove(previewKey)]);
        const savedImage = await this.pool.query('SELECT 1 FROM images WHERE id=$1', [source.id]);
        if (!savedImage.rowCount) await this.files.remove(originalKey);
      } catch (cleanupError) {
        console.error('Не удалось очистить временно опубликованные файлы:', cleanupError);
      }
      throw error;
    }
    pattern.saved = true;
    workspace.owner = userId;
  }
  async list(userId: string): Promise<HistoryEntry[]> {
    const result = await this.pool.query<HistoryRecord>(
      `${SELECT_HISTORY} WHERE i.user_id=$1 ORDER BY p.created_at DESC,p.id`,
      [userId],
    );
    return result.rows.map(publicEntry);
  }
  async get(userId: string, id: string): Promise<HistoryRecord> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
      throw new ApiError(404, 'NOT_FOUND', 'Схема не найдена.');
    const result = await this.pool.query<HistoryRecord>(
      `${SELECT_HISTORY} WHERE i.user_id=$1 AND p.id=$2`,
      [userId, id],
    );
    if (!result.rows[0])
      throw new ApiError(
        404,
        'NOT_FOUND',
        'Схема не найдена или принадлежит другому пользователю.',
      );
    return result.rows[0];
  }
  async detail(userId: string, id: string): Promise<HistoryEntry> {
    return publicEntry(await this.get(userId, id));
  }
}
