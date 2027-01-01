import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { openConsultant, type Agent, type Consultant } from '../booking-helpers.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';

let ctx: TestContext;
let consultant: Consultant;
let customer: Agent;
let other: Agent;
beforeAll(async () => {
  ctx = await createTestContext();
  consultant = await openConsultant(ctx, 'saved@example.com');
  await openConsultant(ctx, 'not-saved@example.com');
  customer = (await signedUpAgent(ctx, 'fan@example.com')).agent;
  other = (await signedUpAgent(ctx, 'other-fan@example.com')).agent;
});
afterAll(async () => {
  await ctx.cleanup();
});

const path = (id = consultant.id) => `/api/v1/consultants/${id}/favourite`;
const saved = async (agent: Agent) => {
  const { body } = await agent.get('/api/v1/consultants?favourites=true').expect(200);
  return { ids: body.consultants.map((c: { id: string }) => c.id) as string[], total: body.total };
};

it('saves and removes, twice without an error, and only for that customer', async () => {
  await customer.get(path()).expect(200, { favourite: false });
  await customer.put(path()).expect(204);
  await customer.put(path()).expect(204);
  await customer.get(path()).expect(200, { favourite: true });
  expect(await saved(customer)).toEqual({ ids: [consultant.id], total: 1 });
  expect(await saved(other)).toEqual({ ids: [], total: 0 });

  await other.delete(path()).expect(204); // does not touch the other person's list
  expect((await saved(customer)).total).toBe(1);
  await customer.delete(path()).expect(204);
  await customer.delete(path()).expect(204);
  expect(await saved(customer)).toEqual({ ids: [], total: 0 });
});

it('keeps one entry when two requests save at once', async () => {
  const results = await Promise.all([other.put(path()), other.put(path())]);
  expect(results.map((r) => r.status)).toEqual([204, 204]);
  expect((await saved(other)).total).toBe(1);
});

it('refuses yourself, unknown people and other roles', async () => {
  await consultant.agent.put(path()).expect(400);
  await customer.put(path('00000000-0000-4000-8000-000000000000')).expect(404);
  await customer.put(path('nobody')).expect(400);
  await customer.get('/api/v1/consultants?favourites=maybe').expect(400);
  await request(ctx.app).put(path()).expect(401);
  const { agent: admin } = await loggedInAdmin(ctx);
  await admin.put(path()).expect(403);
});

it('hides a suspended consultant and shows them again afterwards', async () => {
  await customer.put(path()).expect(204);
  const { agent: admin } = await loggedInAdmin(ctx, 'fav-admin@example.com');
  await admin.post(`/api/v1/admin/users/${consultant.id}/suspend`).expect(204);
  expect((await saved(customer)).total).toBe(0);
  await admin.post(`/api/v1/admin/users/${consultant.id}/unsuspend`).expect(204);
  expect((await saved(customer)).total).toBe(1);
});
