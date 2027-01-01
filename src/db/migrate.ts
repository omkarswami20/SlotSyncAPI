import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './client.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
// src/db -> project root /migrations (works from src/ with tsx and from dist/ after build)
const defaultDir = path.resolve(here, '..', '..', 'migrations');

/**
 * The file and the note that it ran, in one transaction. If they were separate, a crash in between
 * would run the file again at the next start, which fails, and the server could never start again.
 */
function withRecord(sql: string, file: string): string {
  const name = file.replaceAll("'", "''");
  const record = `INSERT INTO schema_migrations (name, applied_at) VALUES ('${name}', ${Date.now()});`;
  const ownCommit = /\bCOMMIT;\s*$/;
  return ownCommit.test(sql)
    ? sql.replace(ownCommit, () => `${record}\nCOMMIT;`)
    : `BEGIN;\n${sql}\n${record}\nCOMMIT;`;
}

/** Applies every migrations/*.sql file once, in filename order, and records it. */
export async function runMigrations(db: Db, dir: string = defaultDir): Promise<string[]> {
  await db.execute(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY,
       applied_at INTEGER NOT NULL
     ) STRICT`,
  );
  const applied = new Set(
    (await db.execute('SELECT name FROM schema_migrations')).rows.map((r) => String(r.name)),
  );
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const ran: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(dir, file), 'utf8');
    // executeMultiple handles triggers and multi-statement files.
    await db.executeMultiple(withRecord(sql, file));
    ran.push(file);
  }
  return ran;
}
