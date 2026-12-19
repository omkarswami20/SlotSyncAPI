import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../helpers.ts';

const WEB = 'http://localhost:5173';
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({ CORS_ORIGINS: WEB });
});
afterAll(async () => {
  await ctx.cleanup();
});

describe('CORS for the separate frontend', () => {
  it('answers the preflight for the allowed origin with credentials enabled', async () => {
    const res = await request(ctx.app)
      .options('/api/v1/auth/login')
      .set('Origin', WEB)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type')
      .expect(204);
    expect(res.headers['access-control-allow-origin']).toBe(WEB);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-allow-headers']).toMatch(/content-type/i);
  });

  it('lets the allowed origin log in cross-origin and receive the cookie', async () => {
    await request(ctx.app)
      .post('/api/v1/auth/register')
      .set('Origin', WEB)
      .send({ fullName: 'Cors User', email: 'cors@example.com', password: 'Passw0rd!long' })
      .expect(201);
    const res = await request(ctx.app)
      .post('/api/v1/auth/login')
      .set('Origin', WEB)
      .send({ email: 'cors@example.com', password: 'Passw0rd!long' })
      .expect(200);
    expect(res.headers['access-control-allow-origin']).toBe(WEB);
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly/i);
  });

  it('does not grant CORS to other origins, and blocks their writes', async () => {
    const pre = await request(ctx.app)
      .options('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
    await request(ctx.app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'cors@example.com', password: 'Passw0rd!long' })
      .expect(403);
  });
});

describe('SameSite=None mode (cross-site cookies)', () => {
  let strict: TestContext;
  beforeAll(async () => {
    strict = await createTestContext({ CORS_ORIGINS: WEB, COOKIE_SAMESITE: 'none' });
  });
  afterAll(async () => {
    await strict.cleanup();
  });

  it('rejects a state-changing request that carries a cookie but no Origin', async () => {
    await request(strict.app).post('/api/v1/auth/logout').set('Cookie', 'sid=whatever').expect(403);
  });

  it('still accepts cookie-less requests without Origin and cookie requests from the allowed origin', async () => {
    await request(strict.app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: 'Passw0rd!long' })
      .expect(401);
    await request(strict.app)
      .post('/api/v1/auth/logout')
      .set('Origin', WEB)
      .set('Cookie', 'sid=whatever')
      .expect(204);
  });
});
