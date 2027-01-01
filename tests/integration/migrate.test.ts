import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createDb, type Db } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';

let dir: string;
let db: Db;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'slotsync-migrate-'));
  db = createDb({ TURSO_DATABASE_URL: ':memory:' });
});
afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

const save = (name: string, sql: string) => writeFile(path.join(dir, name), sql);
const names = async (sql: string) => (await db.execute(sql)).rows.map((r) => String(r.name));
const tables = () =>
  names("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('a', 'b')");
const recorded = () => names('SELECT name FROM schema_migrations');

it('runs each file once, with or without its own transaction', async () => {
  await save('001.sql', 'CREATE TABLE a (x INTEGER); -- the end');
  await save('002.sql', 'BEGIN;\nCREATE TABLE b (x INTEGER);\nCOMMIT;\n');
  expect(await runMigrations(db, dir)).toEqual(['001.sql', '002.sql']);
  expect(await runMigrations(db, dir)).toEqual([]);
  expect(await recorded()).toEqual(['001.sql', '002.sql']);
});

it.each([
  ['without', 'CREATE TABLE a (x INTEGER);\nBROKEN;'],
  ['with', 'BEGIN;\nCREATE TABLE a (x INTEGER);\nBROKEN;\nCOMMIT;'],
])('leaves nothing behind when a file %s its own transaction fails', async (_kind, sql) => {
  await save('001.sql', sql);
  await expect(runMigrations(db, dir)).rejects.toThrow();
  expect(await tables()).toEqual([]);
  expect(await recorded()).toEqual([]);

  await save('001.sql', 'CREATE TABLE a (x INTEGER);');
  expect(await runMigrations(db, dir)).toEqual(['001.sql']);
});
