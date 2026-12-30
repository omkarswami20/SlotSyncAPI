import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestContext, signedUpAgent, type TestContext } from '../helpers.ts';

let ctx: TestContext;
let agent: Awaited<ReturnType<typeof signedUpAgent>>['agent'];
beforeAll(async () => {
  ctx = await createTestContext();
  agent = (await signedUpAgent(ctx, 'errors@example.com')).agent;
});
afterAll(async () => {
  await ctx.cleanup();
});

const login = () => request(ctx.app).post('/api/v1/auth/login');

describe('every failure has the right status, a code and a request ID', () => {
  const cases: [string, () => request.Test, number, string][] = [
    ['invalid field', () => login().send({ email: 'x' }), 400, 'VALIDATION_ERROR'],
    [
      'broken JSON',
      () => login().set('Content-Type', 'application/json').send('{"a":'),
      400,
      'INVALID_JSON',
    ],
    ['undecodable address', () => agent.delete('/api/v1/services/%FF'), 400, 'BAD_REQUEST'],
    ['not logged in', () => request(ctx.app).get('/api/v1/bookings'), 401, 'UNAUTHENTICATED'],
    [
      'wrong password',
      () => login().send({ email: 'errors@example.com', password: 'wrong-password' }),
      401,
      'INVALID_CREDENTIALS',
    ],
    ['wrong role', () => agent.get('/api/v1/admin/users'), 403, 'FORBIDDEN'],
    ['unknown route', () => agent.get('/api/v1/nope'), 404, 'NOT_FOUND'],
    [
      'duplicate email',
      () =>
        request(ctx.app)
          .post('/api/v1/auth/register')
          .send({ fullName: 'Again', email: 'errors@example.com', password: 'Passw0rd!long' }),
      409,
      'EMAIL_TAKEN',
    ],
    [
      'body too large',
      () => login().send({ email: 'x'.repeat(200_000) }),
      413,
      'PAYLOAD_TOO_LARGE',
    ],
    [
      'form instead of JSON',
      () => login().type('form').send('email=a'),
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    ],
    [
      'unknown charset',
      () => login().set('Content-Type', 'application/json; charset=latin1').send('{}'),
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    ],
    [
      'AI not set up',
      () =>
        agent.post('/api/v1/ai/parse-booking-request').send({ text: 'call me', timeZone: 'UTC' }),
      503,
      'AI_NOT_CONFIGURED',
    ],
  ];

  it.each(cases)('%s', async (_name, send, status, code) => {
    const res = await send();
    expect(res.status).toBe(status);
    expect(res.body.error).toMatchObject({
      code,
      message: expect.any(String),
      requestId: res.headers['x-request-id'],
    });
  });

  it('a request without a body needs no content type', async () => {
    await agent.post('/api/v1/bookings/00000000-0000-4000-8000-000000000000/cancel').expect(404);
  });

  it('a busy database is 503 with Retry-After, and a bug is 500 without details', async () => {
    const execute = vi.spyOn(ctx.db, 'execute');
    const busy = Object.assign(new Error('SQLITE_BUSY: database is locked'), {
      name: 'LibsqlError',
      code: 'SQLITE_BUSY',
    });
    execute.mockRejectedValueOnce(busy);
    const unavailable = await agent.get('/api/v1/auth/me').expect(503);
    expect(unavailable.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(unavailable.headers['retry-after']).toBe('2');

    execute.mockRejectedValueOnce(new TypeError('fetch failed')); // Turso cannot be reached
    await agent.get('/api/v1/auth/me').expect(503);

    execute.mockRejectedValueOnce(new Error('secret detail'));
    const bug = await agent.get('/api/v1/auth/me').expect(500);
    expect(bug.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(bug.body)).not.toMatch(/secret/);
    execute.mockRestore();
  });
});
