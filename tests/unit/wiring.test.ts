import { Controller, Get, Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { pino } from 'pino';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.ts';
import { appOptions, configureApp } from '../../src/app.setup.ts';
import { ENV, loadEnv } from '../../src/config/env.ts';
import { AdminService } from '../../src/modules/admin/admin.service.ts';
import type { AuthService } from '../../src/modules/auth/auth.service.ts';
import { SessionPruneJob } from '../../src/modules/auth/session-prune.job.ts';
import { createTestContext, signedUpAgent } from '../helpers.ts';

describe('module wiring', () => {
  it('mounts features under /api/v1 and health at the root', async () => {
    const ctx = await createTestContext();
    await request(ctx.app).get('/health').expect(200);
    await request(ctx.app).get('/api/v1/health').expect(404);
    await request(ctx.app).get('/api/v1/auth/me').expect(401);
    await request(ctx.app).get('/auth/me').expect(404);
    await ctx.cleanup();
  });

  it('hides unknown paths of private areas from anonymous callers', async () => {
    const ctx = await createTestContext();
    await request(ctx.app).get('/api/v1/admin/nope').expect(401);
    await request(ctx.app).get('/api/v1/services').expect(401); // only POST exists
    const { agent } = await signedUpAgent(ctx, 'curious@example.com');
    await agent.get('/api/v1/admin/nope').expect(404);
    await agent.get('/api/v1/services').expect(404);
    await ctx.cleanup();
  });

  it('fails clearly at startup when a module does not import what it needs', async () => {
    @Module({ providers: [AdminService] })
    class NeedyModule {}
    await expect(Test.createTestingModule({ imports: [NeedyModule] }).compile()).rejects.toThrow(
      /AdminService.*UsersService/,
    );
  });

  it('refuses everybody on a route that declares nothing', async () => {
    @Controller('undeclared')
    class UndeclaredController {
      @Get()
      read() {
        return 'secret';
      }
    }
    const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent', TURSO_DATABASE_URL: ':memory:' });
    const testingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [UndeclaredController],
    })
      .overrideProvider(ENV)
      .useValue(env)
      .compile();
    const app = testingModule.createNestApplication<NestExpressApplication>(appOptions);
    configureApp(app);
    await app.init();
    const agent = request.agent(app.getHttpServer());
    await agent.get('/undeclared').expect(401);
    await agent
      .post('/api/v1/auth/register')
      .send({ fullName: 'Test User', email: 'curious@example.com', password: 'Passw0rd!long' })
      .expect(201);
    await agent.get('/undeclared').expect(403);
    await app.close();
  });
});

describe('session prune job', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs at startup and every hour, survives failures and can be stopped', async () => {
    const hour = 60 * 60 * 1000;
    const pruneExpiredSessions = vi.fn().mockRejectedValue(new Error('boom'));
    const job = new SessionPruneJob(
      { pruneExpiredSessions } as unknown as AuthService,
      pino({ level: 'silent' }),
    );
    job.onApplicationBootstrap();
    expect(pruneExpiredSessions).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2.5 * hour);
    expect(pruneExpiredSessions).toHaveBeenCalledTimes(3);
    job.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(5 * hour);
    expect(pruneExpiredSessions).toHaveBeenCalledTimes(3);
  });
});
