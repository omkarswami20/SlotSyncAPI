import { loadEnv } from '../config/env.ts';
import { createDb } from '../db/client.ts';
import { runMigrations } from '../db/migrate.ts';

const db = createDb(loadEnv());
const applied = await runMigrations(db);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
db.close();
