import { createClient, type Client } from '@libsql/client';
import type { Env } from '../config/env.ts';

export type Db = Client;

/** Injection token for the database client. */
export const DB = Symbol('DB');

export function createDb(env: Pick<Env, 'TURSO_DATABASE_URL' | 'TURSO_AUTH_TOKEN'>): Db {
  const db = createClient({
    url: env.TURSO_DATABASE_URL,
    ...(env.TURSO_AUTH_TOKEN ? { authToken: env.TURSO_AUTH_TOKEN } : {}),
  });
  return db;
}
