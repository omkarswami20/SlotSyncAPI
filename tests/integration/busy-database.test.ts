import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createDb, type Db } from '../../src/db/client.ts';
import { withTransaction } from '../../src/db/transaction.ts';

let dir: string;
let file: string;
let db: Db;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'slotsync-busy-'));
  file = path.join(dir, 'test.db').replaceAll('\\', '/');
  db = createDb({ TURSO_DATABASE_URL: `file:${file}` });
  await db.execute('CREATE TABLE notes (text TEXT)');
});
afterEach(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
});

/** Another program that holds the write lock for a moment. Resolves as soon as it has the lock. */
async function otherProgramWrites() {
  const code = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.exec('PRAGMA busy_timeout = 2000');
    db.exec("BEGIN IMMEDIATE; INSERT INTO notes VALUES ('theirs')");
    console.log('locked');
    setTimeout(() => db.exec('COMMIT'), 300);`;
  const child = spawn(process.execPath, ['-e', code, file], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await once(child.stdout, 'data');
}
const add = { sql: 'INSERT INTO notes VALUES (?)', args: ['mine'] };

it.each([
  ['a statement', () => db.execute(add)],
  ['a transaction', () => withTransaction(db, (tx) => tx.execute(add))],
])('%s waits while another program writes to the file', async (_what, write) => {
  await otherProgramWrites();
  await write();
  const { rows } = await db.execute('SELECT text FROM notes');
  expect(rows.map((r) => r.text)).toEqual(['theirs', 'mine']);
});
