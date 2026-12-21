import { createHash, randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import type { Pool, PoolClient } from 'pg';
import { transaction } from '../database/index.js';
import { ApiError } from '../errors.js';
import { credentials } from './validation.js';

export const SESSION_SECONDS = 7 * 24 * 60 * 60;
export const AUTH_COOKIE = 'knitting_session';
export interface User {
  id: string;
  login: string;
}
export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
export function randomToken(): string {
  return randomBytes(32).toString('hex');
}

export class AuthService {
  private dummyHash: Promise<string> | undefined;
  constructor(private readonly pool: Pool) {}

  private async createSession(client: PoolClient, user: User, previous?: string) {
    if (previous)
      await client.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash(previous)]);
    await client.query('DELETE FROM sessions WHERE expires_at <= now() AND user_id = $1', [
      user.id,
    ]);
    const token = randomToken();
    await client.query(
      "INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,now() + $4 * interval '1 second')",
      [randomUUID(), user.id, tokenHash(token), SESSION_SECONDS],
    );
    return { user, token };
  }

  async register(body: unknown, previous?: string) {
    const { login, password } = credentials(body);
    const hash = await argon2.hash(password, { type: argon2.argon2id });
    try {
      return await transaction(this.pool, async (client) => {
        const user = { id: randomUUID(), login };
        await client.query('INSERT INTO users(id,login,password_hash) VALUES($1,$2,$3)', [
          user.id,
          login,
          hash,
        ]);
        return this.createSession(client, user, previous);
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new ApiError(409, 'INUSER_007', 'Этот логин уже зарегистрирован.');
      throw error;
    }
  }

  async login(body: unknown, previous?: string) {
    const { login, password } = credentials(body);
    const result = await this.pool.query<User & { password_hash: string }>(
      'SELECT id,login,password_hash FROM users WHERE sha256(login::bytea) = sha256($1::text::bytea) AND login = $1::text',
      [login],
    );
    const record = result.rows[0];
    this.dummyHash ??= argon2.hash(randomToken(), { type: argon2.argon2id });
    const hash = record?.password_hash ?? (await this.dummyHash);
    if (!(await argon2.verify(hash, password)) || !record)
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Неверный логин или пароль.');
    return transaction(this.pool, (client) =>
      this.createSession(client, { id: record.id, login: record.login }, previous),
    );
  }

  async current(token?: string): Promise<User | null> {
    if (!token) return null;
    const result = await this.pool.query<User>(
      `SELECT u.id,u.login FROM users u JOIN sessions s ON s.user_id=u.id
      WHERE s.token_hash=$1 AND s.expires_at>now()`,
      [tokenHash(token)],
    );
    return result.rows[0] ?? null;
  }

  async logout(token?: string): Promise<void> {
    if (token)
      await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash(token)]);
  }
}
