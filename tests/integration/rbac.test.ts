import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.cleanup();
});

const application = {
  headline: 'Senior career coach',
  bio: 'Ten years of helping engineers plan their careers and prepare for interviews.',
};

describe('401 without credentials', () => {
  const protectedRoutes: Array<['get' | 'post', string]> = [
    ['get', '/api/v1/auth/me'],
    ['post', '/api/v1/auth/change-password'],
    ['post', '/api/v1/consultant-applications'],
    ['get', '/api/v1/consultant-applications/mine'],
    ['get', '/api/v1/admin/users'],
    ['get', '/api/v1/admin/consultant-applications'],
  ];
  for (const [method, url] of protectedRoutes) {
    it(`${method.toUpperCase()} ${url}`, async () => {
      await request(ctx.app)[method](url).expect(401);
    });
  }
});

describe('403 for the wrong role', () => {
  it('customer cannot use admin endpoints', async () => {
    const { agent } = await signedUpAgent(ctx, 'cust@example.com');
    await agent.get('/api/v1/admin/users').expect(403);
    await agent.get('/api/v1/admin/consultant-applications').expect(403);
    await agent
      .post('/api/v1/admin/users/00000000-0000-4000-8000-000000000000/suspend')
      .expect(403);
  });
});

describe('consultant application flow', () => {
  it('apply, admin approves, role is granted', async () => {
    const { agent, user } = await signedUpAgent(ctx, 'future-consultant@example.com');
    const created = await agent
      .post('/api/v1/consultant-applications')
      .send(application)
      .expect(201);
    expect(created.body.application.status).toBe('pending');

    // a second pending application is blocked by the partial unique index
    const dup = await agent.post('/api/v1/consultant-applications').send(application).expect(409);
    expect(dup.body.error.code).toBe('APPLICATION_PENDING');

    const { agent: admin } = await loggedInAdmin(ctx);
    const pending = await admin
      .get('/api/v1/admin/consultant-applications?status=pending')
      .expect(200);
    expect(pending.body.applications.map((a: { userId: string }) => a.userId)).toContain(user.id);

    await admin
      .post(`/api/v1/admin/consultant-applications/${created.body.application.id}/approve`)
      .expect(204);
    // approving twice is a conflict, not a second grant
    await admin
      .post(`/api/v1/admin/consultant-applications/${created.body.application.id}/approve`)
      .expect(409);

    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect([...me.body.user.roles].sort()).toEqual(['consultant', 'customer']);
  });

  it('a rejected application does not grant the role', async () => {
    const { agent } = await signedUpAgent(ctx, 'rejected@example.com');
    const created = await agent
      .post('/api/v1/consultant-applications')
      .send(application)
      .expect(201);
    const { agent: admin } = await loggedInAdmin(ctx, 'admin2@example.com');
    await admin
      .post(`/api/v1/admin/consultant-applications/${created.body.application.id}/reject`)
      .expect(204);
    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect(me.body.user.roles).toEqual(['customer']);
  });

  it('validates the application body', async () => {
    const { agent } = await signedUpAgent(ctx, 'badapp@example.com');
    await agent
      .post('/api/v1/consultant-applications')
      .send({ headline: 'x', bio: 'short' })
      .expect(400);
  });
});

describe('suspension', () => {
  it('suspended users are signed out immediately and cannot log back in', async () => {
    const { agent, user, password } = await signedUpAgent(ctx, 'suspendme@example.com');
    const { agent: admin } = await loggedInAdmin(ctx, 'admin3@example.com');

    await admin.post(`/api/v1/admin/users/${user.id}/suspend`).expect(204);
    await agent.get('/api/v1/auth/me').expect(401); // sessions were revoked
    const login = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'suspendme@example.com', password })
      .expect(403);
    expect(login.body.error.code).toBe('ACCOUNT_SUSPENDED');

    await admin.post(`/api/v1/admin/users/${user.id}/unsuspend`).expect(204);
    await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'suspendme@example.com', password })
      .expect(200);
  });

  it('an admin cannot suspend themselves', async () => {
    const { agent: admin, id } = await loggedInAdmin(ctx, 'admin4@example.com');
    const res = await admin.post(`/api/v1/admin/users/${id}/suspend`).expect(409);
    expect(res.body.error.code).toBe('CANNOT_SUSPEND_SELF');
  });

  it('lists users with pagination for admins', async () => {
    const { agent: admin } = await loggedInAdmin(ctx, 'admin5@example.com');
    const res = await admin.get('/api/v1/admin/users?limit=2&page=1').expect(200);
    expect(res.body.users).toHaveLength(2);
    expect(res.body.total).toBeGreaterThan(2);
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
  });
});
