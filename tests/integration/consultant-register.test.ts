import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, loggedInAdmin, type TestContext } from '../helpers.ts';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.cleanup();
});

const body = (email: string) => ({
  fullName: 'New Consultant',
  email,
  password: 'Passw0rd!long',
  headline: 'Yoga teacher',
  bio: 'I have taught yoga for six years to beginners and office workers.',
});

async function join(email: string) {
  const agent = request.agent(ctx.app);
  const res = await agent.post('/api/v1/auth/register-consultant').send(body(email)).expect(201);
  return { agent, user: res.body.user as { id: string; roles: string[] } };
}

describe('consultant registration', () => {
  it('creates an applicant with no booking or consultant powers', async () => {
    const { agent, user } = await join('applicant@example.com');
    expect(user.roles).toEqual(['applicant']);
    await agent.get('/api/v1/services/mine').expect(403);
    await agent.get('/api/v1/availability/mine').expect(403);
    await agent.get('/api/v1/services/catalog').expect(403);
    await agent.get('/api/v1/bookings').expect(403);
    await agent.get('/api/v1/admin/users').expect(403);
    const mine = await agent.get('/api/v1/consultant-applications/mine').expect(200);
    expect(mine.body.applications).toHaveLength(1);
    expect(mine.body.applications[0].status).toBe('pending');
  });

  it('after approval is a consultant only: offers services, cannot book', async () => {
    const { agent } = await join('approved@example.com');
    const id = (await agent.get('/api/v1/consultant-applications/mine')).body.applications[0].id;
    const { agent: admin } = await loggedInAdmin(ctx);
    await admin.post(`/api/v1/admin/consultant-applications/${id}/approve`).expect(204);

    const me = await agent.get('/api/v1/auth/me').expect(200);
    expect(me.body.user.roles).toEqual(['consultant']);
    await agent.get('/api/v1/services/mine').expect(200);
    await agent.get('/api/v1/bookings').expect(200);
    await agent
      .post('/api/v1/bookings')
      .send({
        serviceId: '00000000-0000-4000-8000-000000000000',
        startAt: '2099-01-01T10:00:00.000Z',
      })
      .expect(403);
  });

  it('rejects a used email and a missing headline, creating nothing', async () => {
    await join('twice@example.com');
    const again = await request(ctx.app)
      .post('/api/v1/auth/register-consultant')
      .send(body('twice@example.com'))
      .expect(409);
    expect(again.body.error.code).toBe('EMAIL_TAKEN');
    await request(ctx.app)
      .post('/api/v1/auth/register-consultant')
      .send({ ...body('half@example.com'), headline: '' })
      .expect(400);
    await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'half@example.com', password: 'Passw0rd!long' })
      .expect(401);
  });
});
