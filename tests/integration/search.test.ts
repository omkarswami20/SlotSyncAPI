import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Agent } from '../booking-helpers.ts';
import {
  approvedConsultant,
  createTestContext,
  loggedInAdmin,
  signedUpAgent,
  type TestContext,
} from '../helpers.ts';

interface Found {
  id: string;
  fullName: string;
  services: { name: string }[];
}
type Offer = [name: string, durationMinutes: number, priceInr: number];

let ctx: TestContext;
let customer: Agent;
let customerId: string;
/** Past sessions so far. They may not overlap, because they share the customer. */
let sessions = 0;
const ids: Record<string, string> = {};
const agents: Record<string, Agent> = {};

/** A consultant with that name, headline, offers and ratings. */
async function add(fullName: string, headline: string, offers: Offer[], ratings: number[] = []) {
  const { agent, id } = await approvedConsultant(ctx, `${fullName.toLowerCase()}@example.com`);
  await agent.patch('/api/v1/auth/me').send({ fullName }).expect(200);
  const bio = 'A text that is long enough to be a bio.';
  await agent.put('/api/v1/consultants/me/profile').send({ headline, bio }).expect(200);
  let serviceId = '';
  for (const [name, durationMinutes, priceInr] of offers) {
    const res = await agent.post('/api/v1/services').send({ name, durationMinutes, priceInr });
    serviceId = res.body.service.id as string;
  }
  for (const rating of ratings) {
    const booking = randomUUID();
    const startAt = ++sessions * 1000;
    await ctx.db.execute({
      sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at,
                                  created_at) VALUES (?, ?, ?, ?, ?, ?, 0)`,
      args: [booking, id, customerId, serviceId, startAt, startAt + 1000],
    });
    await ctx.db.execute({
      sql: 'INSERT INTO reviews (booking_id, rating, created_at) VALUES (?, ?, 0)',
      args: [booking, rating],
    });
  }
  ids[fullName] = id;
  agents[fullName] = agent;
}
beforeAll(async () => {
  ctx = await createTestContext();
  const signedUp = await signedUpAgent(ctx, 'searcher@example.com');
  customer = signedUp.agent;
  customerId = signedUp.user.id;
  const dental: Offer[] = [
    ['Tooth check', 30, 1500],
    ['Braces', 60, 500],
  ];
  await add('Arjun', 'Dentist', dental, [4, 5]);
  await add('bela', 'Career coach', [['Mock interview', 45, 0]], [3]);
  await add('Chitra', '100% honest coach', [['Long_talk', 120, 2000]]);
});
afterAll(async () => {
  await ctx.cleanup();
});

const search = async (query: string, agent = customer) => {
  const { body } = await agent.get(`/api/v1/consultants?${query}`).expect(200);
  return body as { consultants: Found[]; total: number; page: number; limit: number };
};
const names = async (query: string) => (await search(query)).consultants.map((c) => c.fullName);
const services = async (query: string) =>
  (await search(query)).consultants.flatMap((c) => c.services.map((s) => s.name));

describe('search', () => {
  it('lists everybody by name, with a total and without email addresses', async () => {
    const all = await search('');
    expect(all).toMatchObject({ page: 1, limit: 20, total: 3 });
    expect(all.consultants.map((c) => c.fullName)).toEqual(['Arjun', 'bela', 'Chitra']);
    expect(all.consultants[0]).toMatchObject({
      headline: 'Dentist',
      rating: { average: 4.5, count: 2 },
    });
    expect(JSON.stringify(all)).not.toMatch(/@example/);
  });

  it('finds words in the service, the name and the headline, in any order', async () => {
    expect(await names('q=COACH')).toEqual(['bela', 'Chitra']);
    expect(await services('q=arjun%20tooth')).toEqual(['Tooth check']); // only what matches
    expect(await names('q=dentist%20interview')).toEqual([]);
  });

  it('takes special characters literally', async () => {
    expect(await names('q=%25')).toEqual(['Chitra']); // "%"
    expect(await names('q=_')).toEqual(['Chitra']);
    expect(await names(`q=${encodeURIComponent("' OR 1=1 --")}`)).toEqual([]);
    expect(await names(`q=${encodeURIComponent('\\')}`)).toEqual([]);
  });

  it('filters by price and duration of the same service', async () => {
    expect(await services('maxPrice=0')).toEqual(['Mock interview']);
    expect(await services('minPrice=500&maxPrice=1500')).toEqual(['Braces', 'Tooth check']);
    expect(await services('minDuration=46&maxDuration=119')).toEqual(['Braces']);
    // Arjun has a cheap service and a short one, but no service that is both.
    expect(await names('maxPrice=500&maxDuration=30')).toEqual([]);
  });

  it('filters by the average that is shown', async () => {
    expect(await names('minRating=4.5')).toEqual(['Arjun']);
    expect(await names('minRating=3')).toEqual(['Arjun', 'bela']); // without reviews: left out
  });

  it('sorts by price and rating', async () => {
    expect(await names('sort=price-low')).toEqual(['bela', 'Arjun', 'Chitra']);
    expect(await names('sort=price-high')).toEqual(['Chitra', 'Arjun', 'bela']);
    expect(await names('sort=rating')).toEqual(['Arjun', 'bela', 'Chitra']);
  });

  it('pages without gaps or repeats', async () => {
    const pages = [];
    for (const page of [1, 2, 3, 4]) pages.push(...(await names(`limit=1&page=${page}`)));
    expect(pages).toEqual(['Arjun', 'bela', 'Chitra']);
    expect((await search('limit=1&page=4')).total).toBe(3);
  });

  it('leaves out the viewer, inactive services and suspended consultants', async () => {
    const own = await search('', agents.Arjun);
    expect(own.consultants.map((c) => c.id)).toEqual([ids.bela, ids.Chitra]);

    const { body } = await agents.bela!.get('/api/v1/services/mine');
    await agents.bela!.delete(`/api/v1/services/${body.services[0].id}`).expect(204);
    const { agent: admin } = await loggedInAdmin(ctx);
    await admin.post(`/api/v1/admin/users/${ids.Chitra}/suspend`).expect(204);
    expect(await names('')).toEqual(['Arjun']);
  });

  it('refuses bad filters and other roles', async () => {
    for (const bad of [
      'sort=best',
      'limit=51',
      'page=0',
      'minRating=6',
      'maxPrice=-1',
      'minPrice=10&maxPrice=5',
      'minDuration=60&maxDuration=30',
      `q=${'x'.repeat(101)}`,
    ]) {
      await customer.get(`/api/v1/consultants?${bad}`).expect(400);
    }
    await request(ctx.app).get('/api/v1/consultants').expect(401);
    const { agent: admin } = await loggedInAdmin(ctx, 'search-admin@example.com');
    await admin.get('/api/v1/consultants').expect(403);
  });
});
