import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openConsultant } from '../booking-helpers.ts';
import {
  approvedConsultant,
  createTestContext,
  loggedInAdmin,
  signedUpAgent,
  type TestContext,
} from '../helpers.ts';

const MINE = '/api/v1/consultants/me/profile';
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.cleanup();
});

const visit = (id: string) => request(ctx.app).get(`/api/v1/consultants/${id}`);
const text = {
  headline: 'Interview coach',
  bio: 'I help people prepare for interviews, one honest question at a time.',
};

describe('public profile', () => {
  it('is open to visitors and shows active services but no email address', async () => {
    const c = await openConsultant(ctx, 'public@example.com');
    const extra = await c.agent
      .post('/api/v1/services')
      .send({ name: 'Old call', durationMinutes: 30 })
      .expect(201);
    await c.agent.delete(`/api/v1/services/${extra.body.service.id}`).expect(204);

    const { body } = await visit(c.id).expect(200);
    expect(body.consultant).toMatchObject({
      id: c.id,
      fullName: 'Test User',
      headline: 'Senior career coach', // from the application
      services: [{ id: c.serviceId, name: 'Career call', durationMinutes: 60, priceInr: 500 }],
    });
    expect(body.consultant.services).toHaveLength(1);
    expect(JSON.stringify(body)).not.toMatch(/@example\.com/);
  });

  it('does not exist for somebody who cannot be booked', async () => {
    const noService = await approvedConsultant(ctx, 'empty@example.com');
    await visit(noService.id).expect(404);
    const { user } = await signedUpAgent(ctx, 'plain-customer@example.com');
    await visit(user.id).expect(404);
    await visit('not-an-id').expect(400);

    const c = await openConsultant(ctx, 'suspended@example.com');
    const { agent: admin } = await loggedInAdmin(ctx, 'profile-admin@example.com');
    await admin.post(`/api/v1/admin/users/${c.id}/suspend`).expect(204);
    await visit(c.id).expect(404);
  });
});

describe('my profile', () => {
  it('starts with the application and can be changed', async () => {
    const c = await openConsultant(ctx, 'editor@example.com');
    const before = await c.agent.get(MINE).expect(200);
    expect(before.body.profile.headline).toBe('Senior career coach');

    await c.agent.put(MINE).send(text).expect(200, { profile: text });
    expect((await visit(c.id).expect(200)).body.consultant).toMatchObject(text);
    const { agent: customer } = await signedUpAgent(ctx, 'browser@example.com');
    const { consultants } = (await customer.get('/api/v1/services/catalog').expect(200)).body;
    expect(consultants.find((x: { id: string }) => x.id === c.id)).toMatchObject(text);
    // The working hours live in the same row and are still there.
    expect((await c.agent.get('/api/v1/availability/mine')).body.timezone).toBe('UTC');
  });

  it('can be written before the working hours', async () => {
    const c = await approvedConsultant(ctx, 'early@example.com');
    await c.agent.put(MINE).send(text).expect(200);
    await c.agent.get('/api/v1/availability/mine').expect(200, { timezone: null, rules: [] });
  });

  it('is checked, and only for consultants', async () => {
    const c = await approvedConsultant(ctx, 'short@example.com');
    await c.agent.put(MINE).send({ headline: 'Hi', bio: text.bio }).expect(400);
    await c.agent.put(MINE).send({ headline: text.headline }).expect(400);
    const { agent: customer } = await signedUpAgent(ctx, 'not-me@example.com');
    await customer.get(MINE).expect(403);
    await customer.put(MINE).send(text).expect(403);
    await request(ctx.app).get(MINE).expect(401);
  });
});
