import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { loadEnv } from '../config/env.ts';
import { createDb } from '../db/client.ts';
import { runMigrations } from '../db/migrate.ts';

// Admin accounts are never created through a public endpoint. Run: npm run seed:admin
const env = loadEnv();
if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
  console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (min 8 chars) in your environment first.');
  process.exit(1);
}

const db = createDb(env);
await runMigrations(db);

const email = env.ADMIN_EMAIL.toLowerCase();
const existing = await db.execute({ sql: 'SELECT id FROM users WHERE email = ?', args: [email] });
let userId = existing.rows[0] ? String(existing.rows[0].id) : null;

if (!userId) {
  userId = randomUUID();
  await db.execute({
    sql: `INSERT INTO users (id, email, password_hash, full_name, status, created_at)
          VALUES (?, ?, ?, 'Administrator', 'active', ?)`,
    args: [userId, email, await argon2.hash(env.ADMIN_PASSWORD), Date.now()],
  });
  console.log(`Created admin user ${email}`);
} else {
  console.log(`User ${email} already exists, granting admin role.`);
}

await db.execute({
  sql: "INSERT OR IGNORE INTO user_roles (user_id, role) VALUES (?, 'admin')",
  args: [userId],
});
console.log('Admin role granted.');
db.close();
