import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import argon2 from 'argon2';
import type { Express } from 'express';
import request from 'supertest';
import { AppModule } from '../src/app.module.ts';
import { appOptions, configureApp } from '../src/app.setup.ts';
import { CLOCK, type Clock } from '../src/common/clock.ts';
import { ENV, loadEnv } from '../src/config/env.ts';
import { DB, type Db } from '../src/db/client.ts';
import { LiveStreams } from '../src/modules/live/live-streams.service.ts';

export interface TestContext {
  app: Express;
  db: Db;
  dir: string;
  /** Starts a real HTTP server, for connections that stay open. Returns its address. */
  listen: () => Promise<string>;
  /** How many live connections the server holds. */
  liveStreams: () => number;
  /** Stops the app and keeps the database. */
  stop: () => Promise<void>;
  /** Stops the app and deletes the database. */
  cleanup: () => Promise<void>;
}

/**
 * Fresh app + fresh local SQLite file with all migrations applied. Pass `dir` of a stopped context to
 * start the app again on its database, and `clock` to decide what time it is.
 */
export async function createTestContext(
  overrides: Record<string, string> = {},
  { dir: existing, clock }: { dir?: string; clock?: Clock } = {},
): Promise<TestContext> {
  const dir = existing ?? (await mkdtemp(path.join(os.tmpdir(), 'slotsync-test-')));
  const dbFile = path.join(dir, 'test.db').split(path.sep).join('/');
  const env = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    TURSO_DATABASE_URL: `file:${dbFile}`,
    ...overrides,
  });
  const testingModule = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue(env)
    .overrideProvider(CLOCK)
    .useValue(clock ?? Date.now)
    .compile();
  const app = testingModule.createNestApplication<NestExpressApplication>(appOptions);
  configureApp(app);
  await app.init();
  return {
    app: app.getHttpAdapter().getInstance(),
    db: app.get<Db>(DB),
    dir,
    listen: async () => {
      await app.listen(0, '127.0.0.1');
      return (await app.getUrl()).replace('[::1]', '127.0.0.1');
    },
    liveStreams: () => app.get(LiveStreams, { strict: false }).count,
    stop: () => app.close(),
    cleanup: async () => {
      await app.close(); // also closes the database
      // Windows may still hold the SQLite file briefly; leftover temp files are harmless.
      await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(
        () => undefined,
      );
    },
  };
}

export async function insertAdmin(db: Db, email: string, password: string): Promise<string> {
  const id = randomUUID();
  await db.execute({
    sql: `INSERT INTO users (id, email, password_hash, full_name, status, created_at)
          VALUES (?, ?, ?, 'Test Admin', 'active', ?)`,
    args: [id, email, await argon2.hash(password), Date.now()],
  });
  await db.execute({
    sql: "INSERT INTO user_roles (user_id, role) VALUES (?, 'admin')",
    args: [id],
  });
  return id;
}

/** A supertest agent that keeps cookies, already registered and logged in. */
export async function signedUpAgent(ctx: TestContext, email: string, password = 'Passw0rd!long') {
  const agent = request.agent(ctx.app);
  const res = await agent
    .post('/api/v1/auth/register')
    .send({ fullName: 'Test User', email, password });
  return { agent, user: res.body.user as { id: string; roles: string[] }, password };
}

export async function loggedInAdmin(ctx: TestContext, email = 'admin@example.com') {
  const password = 'AdminPassw0rd!';
  const id = await insertAdmin(ctx.db, email, password);
  const agent = request.agent(ctx.app);
  await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
  return { agent, id };
}

/** A signed-up user whose consultant application an admin has approved. */
export async function approvedConsultant(ctx: TestContext, email: string) {
  const { agent, user } = await signedUpAgent(ctx, email);
  const created = await agent
    .post('/api/v1/consultant-applications')
    .send({
      headline: 'Senior career coach',
      bio: 'Ten years of helping engineers plan their careers and prepare for interviews.',
    })
    .expect(201);
  const { agent: admin } = await loggedInAdmin(ctx, `admin-for-${email}`);
  await admin
    .post(`/api/v1/admin/consultant-applications/${created.body.application.id}/approve`)
    .expect(204);
  return { agent, id: user.id };
}
