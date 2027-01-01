import { createClient, type Client } from '@libsql/client';
import type { Env } from '../config/env.ts';

export type Db = Client;

/** Injection token for the database client. */
export const DB = Symbol('DB');

/**
 * Local files only: how long to wait while another program writes to the file (a backup, a script, a
 * second server during a restart). Without it SQLite refuses at once. The driver blocks the process
 * while it waits, which is fine for such short writes; Turso does its own waiting.
 */
const BUSY_TIMEOUT_MS = 2_000;

export function createDb(env: Pick<Env, 'TURSO_DATABASE_URL' | 'TURSO_AUTH_TOKEN'>): Db {
  const db = createClient({
    url: env.TURSO_DATABASE_URL,
    timeout: BUSY_TIMEOUT_MS,
    ...(env.TURSO_AUTH_TOKEN ? { authToken: env.TURSO_AUTH_TOKEN } : {}),
  });
  return db;
}
