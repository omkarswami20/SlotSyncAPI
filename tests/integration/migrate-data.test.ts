import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb, type Db } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';

const DAY = 86_400_000;
const all = path.resolve('migrations');
let dir: string;
let db: Db;

const rows = async (sql: string) =>
  (await db.execute(sql)).rows.map((r) => ({ ...r }) as Record<string, unknown>);
const TABLES = ['users', 'sessions', 'services', 'bookings', 'reviews', 'audit_log'];
const snapshot = async () =>
  Object.fromEntries(
    await Promise.all(TABLES.map(async (t) => [t, await rows(`SELECT * FROM ${t}`)] as const)),
  );

/** A database as it was before this branch (016), in use, and then brought up to date. */
let before: Record<string, Record<string, unknown>[]>;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'slotsync-016-'));
  for (const file of await readdir(all)) {
    if (file.endsWith('.sql') && file < '017') {
      await copyFile(path.join(all, file), path.join(dir, file));
    }
  }
  db = createDb({ TURSO_DATABASE_URL: ':memory:' });
  expect((await runMigrations(db, dir)).at(-1)).toBe('016_audit_log.sql');
  const now = Date.now();
  await db.executeMultiple(`
    INSERT INTO users (id, email, password_hash, full_name, status, created_at) VALUES
      ('host', 'host@example.com', 'x', 'Meera Shah', 'active', 1),
      ('guest', 'guest@example.com', 'x', 'Asha Rao', 'active', 2),
      ('new', 'new@example.com', 'x', 'New Guest', 'active', 2),
      ('gone', 'gone@example.com', 'x', 'Old Guest', 'suspended', 3);
    INSERT INTO user_roles VALUES ('host', 'consultant'), ('guest', 'customer'), ('gone', 'customer');
    INSERT INTO sessions VALUES ('hash', 'guest', ${now + DAY}, ${now});
    INSERT INTO consultant_profiles (user_id, timezone, updated_at) VALUES ('host', 'Asia/Kolkata', 1);
    INSERT INTO services (id, consultant_id, name, duration_minutes, price_paise, created_at)
      VALUES ('call', 'host', 'Career call', 60, 50000, 1);
    INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at, status,
                          price_paise, commission_paise, created_at) VALUES
      ('past', 'host', 'guest', 'call', 1000, 3601000, 'confirmed', 50000, 3000, 1),
      ('next', 'host', 'guest', 'call', ${now + DAY}, ${now + DAY + 3_600_000}, 'confirmed', 50000, 3000, 1),
      ('off', 'host', 'guest', 'call', ${now + DAY}, ${now + DAY + 3_600_000}, 'cancelled', 50000, 3000, 1);
    INSERT INTO reviews VALUES ('past', 5, 'Great', 1);
    INSERT INTO audit_log (created_at, actor_id, action, target_id, user_id, request_id)
      VALUES (1, 'host', 'user.suspended', 'gone', 'gone', 'r');
    INSERT INTO outbox (seq, booking_id, kind, payload, idempotency_key, correlation_id, status,
                        attempts, next_attempt_at, expires_at, last_error, created_at) VALUES
      (3, 'past', 'send', '{"referenceId":"past"}', 'k3', 'c', 'delivered', 1, 5, NULL, NULL, 77),
      (8, 'next', 'send', '{"referenceId":"next"}', 'k8', 'c', 'dead', 1, 5, 9, '400', 88),
      (9, 'next', 'cancel_reminders', '{"referenceId":"next"}', 'k9', 'c', 'pending', 4, 6, NULL, '503', 99);
  `);
  before = await snapshot();
  const ran = await runMigrations(db, all);
  expect(ran[0]).toBe('017_user_timezone.sql');
});
afterAll(async () => {
  db.close();
  await rm(dir, { recursive: true, force: true });
});

it('keeps every row, and the keys between the tables', async () => {
  const after = await snapshot();
  for (const table of TABLES) {
    expect(after[table], table).toHaveLength(before[table]!.length);
    before[table]!.forEach((row, i) => expect(after[table]![i]).toMatchObject(row));
  }
  expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  expect(await rows('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
});

it('keeps waiting messages with their order, key and tries', async () => {
  expect(await rows('SELECT * FROM outbox ORDER BY seq')).toMatchObject([
    { seq: 3, reference_id: 'past', status: 'delivered', delivered_at: 77 },
    { seq: 8, reference_id: 'next', status: 'dead', last_error: '400', expires_at: 9 },
    { seq: 9, reference_id: 'next', status: 'pending', idempotency_key: 'k9', attempts: 4 },
  ]);
  await db.execute(`INSERT INTO outbox (reference_id, kind, payload, idempotency_key,
                                        correlation_id, next_attempt_at, created_at)
                    VALUES ('next', 'send', '{}', 'k10', 'c', 1, 1)`);
  expect(await rows('SELECT MAX(seq) AS seq FROM outbox')).toEqual([{ seq: 10 }]);
});

it('puts the new rules on the old data', async () => {
  const insert = (id: string, customer: string, startAt: number) =>
    db.execute({
      sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at, created_at)
            VALUES (?, 'host', ?, 'call', ?, ?, 1)`,
      args: [id, customer, startAt, startAt + 1000],
    });
  await expect(insert('a', 'gone', 1e15)).rejects.toThrow(/CUSTOMER_INACTIVE/);
  await expect(insert('b', 'new', 2000)).rejects.toThrow(/SLOT_TAKEN/); // the old rules still hold
  await insert('c', 'guest', 1e15);
  expect(await runMigrations(db, all)).toEqual([]);
});
