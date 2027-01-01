import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, signedUpAgent, type TestContext } from '../helpers.ts';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.cleanup();
});

describe('health', () => {
  it('GET /health and /ready work', async () => {
    await request(ctx.app).get('/health').expect(200);
    await request(ctx.app).get('/ready').expect(200);
  });
});

describe('register', () => {
  it('creates a customer, sets an HttpOnly cookie, never returns the password hash', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({ fullName: 'Asha Rao', email: 'Asha@Example.com', password: 'Passw0rd!long' })
      .expect(201);
    expect(res.body.user).toMatchObject({
      email: 'asha@example.com',
      fullName: 'Asha Rao',
      roles: ['customer'],
      status: 'active',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('rejects a duplicate email with 409 (case-insensitive)', async () => {
    await signedUpAgent(ctx, 'dupe@example.com');
    const res = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({ fullName: 'Other', email: 'DUPE@example.com', password: 'Passw0rd!long' })
      .expect(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('returns 400 with field details for bad input', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({ fullName: 'A', email: 'nope', password: 'short' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { field: string }) => d.field).sort()).toEqual([
      'email',
      'fullName',
      'password',
    ]);
  });

  it('cannot self-assign a role through the body', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Sneaky',
        email: 'sneaky@example.com',
        password: 'Passw0rd!long',
        roles: ['admin'],
        role: 'admin',
      })
      .expect(201);
    expect(res.body.user.roles).toEqual(['customer']);
  });
});

describe('login / me / logout', () => {
  it('logs in, reads /me, logs out, then /me is 401', async () => {
    await signedUpAgent(ctx, 'flow@example.com');
    const agent = request.agent(ctx.app);
    await agent
      .post('/api/v1/auth/login')
      .send({ email: 'flow@example.com', password: 'Passw0rd!long' })
      .expect(200);
    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect(me.body.user.email).toBe('flow@example.com');
    await agent.post('/api/v1/auth/logout').expect(204);
    await agent.get('/api/v1/auth/me').expect(401);
  });

  it('gives the same generic error for wrong password and unknown email', async () => {
    await signedUpAgent(ctx, 'generic@example.com');
    const wrongPw = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'generic@example.com', password: 'wrong-password' })
      .expect(401);
    const unknown = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'ghost@example.com', password: 'wrong-password' })
      .expect(401);
    expect(wrongPw.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error.message).toBe(wrongPw.body.error.message);
  });

  it('stores only a hash of the session token', async () => {
    await signedUpAgent(ctx, 'hash@example.com');
    const rows = await ctx.db.execute('SELECT id_hash FROM sessions');
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const row of rows.rows) expect(String(row.id_hash)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects a bogus cookie', async () => {
    await request(ctx.app).get('/api/v1/auth/me').set('Cookie', 'sid=not-a-real-token').expect(401);
  });

  it('change-password needs the current one and signs out other devices', async () => {
    const { agent, password } = await signedUpAgent(ctx, 'pw@example.com');
    const other = request.agent(ctx.app);
    await other.post('/api/v1/auth/login').send({ email: 'pw@example.com', password }).expect(200);

    await agent
      .post('/api/v1/auth/change-password')
      .send({ currentPassword: 'wrong-current', newPassword: 'NewPassw0rd!long' })
      .expect(400);
    await agent
      .post('/api/v1/auth/change-password')
      .send({ currentPassword: password, newPassword: 'NewPassw0rd!long' })
      .expect(204);

    await agent.get('/api/v1/auth/me').expect(200); // this device stays signed in
    await other.get('/api/v1/auth/me').expect(401); // the other device is signed out
    await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'pw@example.com', password: 'NewPassw0rd!long' })
      .expect(200);
  });
});

describe('my time zone', () => {
  it('is taken at sign-up or later, apart from the name', async () => {
    const early = await request(ctx.app)
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Early Bird',
        email: 'zone-early@example.com',
        password: 'Passw0rd!long',
        timezone: 'America/New_York',
      })
      .expect(201);
    expect(early.body.user.timezone).toBe('America/New_York');

    const { agent, user } = await signedUpAgent(ctx, 'zone-late@example.com');
    expect(user).toMatchObject({ timezone: null });
    const url = '/api/v1/auth/me';
    await agent.patch(url).send({ timezone: 'Asia/Kolkata' }).expect(200);
    await agent.patch(url).send({ fullName: 'Renamed Person' }).expect(200);
    expect((await agent.get(url)).body.user).toMatchObject({
      fullName: 'Renamed Person',
      timezone: 'Asia/Kolkata',
    });
    await agent.patch(url).send({}).expect(400);
    await agent.patch(url).send({ timezone: 'Mars/Olympus' }).expect(400);
  });
});

describe('a page that still shows somebody else', () => {
  it('is refused, and nothing changes', async () => {
    const { user: first } = await signedUpAgent(ctx, 'shown@example.com');
    const { agent, user: second } = await signedUpAgent(ctx, 'logged-in@example.com');
    const res = await agent
      .patch('/api/v1/auth/me')
      .set('X-Account-Id', first.id)
      .send({ fullName: 'Wrong Person' })
      .expect(409);
    expect(res.body.error.code).toBe('ACCOUNT_CHANGED');
    const me = await agent.get('/api/v1/auth/me').set('X-Account-Id', second.id).expect(200);
    expect(me.body.user.fullName).not.toBe('Wrong Person');
  });
});

describe('errors', () => {
  it('returns the JSON error format for unknown API routes and bad JSON', async () => {
    const nf = await request(ctx.app).get('/api/v1/nope').expect(404);
    expect(nf.body.error).toMatchObject({ code: 'NOT_FOUND' });
    expect(nf.body.error.requestId).toBeTruthy();
    const bad = await request(ctx.app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{not json')
      .expect(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
  });

  it('blocks cross-origin state-changing requests', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'x@example.com', password: 'whatever1' })
      .expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});
