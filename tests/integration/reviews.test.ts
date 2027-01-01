import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  book,
  freeSlots,
  openConsultant,
  type Agent,
  type Consultant,
} from '../booking-helpers.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';

let ctx: TestContext;
let ahead = 0;
beforeAll(async () => {
  ctx = await createTestContext({}, { clock: () => Date.now() + ahead });
});
afterEach(() => {
  ahead = 0;
});
afterAll(async () => {
  await ctx.cleanup();
});

let people = 0;
const newCustomer = async () => (await signedUpAgent(ctx, `guest-${++people}@example.com`)).agent;
const review = (agent: Agent, id: string, body: object = { rating: 5 }) =>
  agent.post(`/api/v1/bookings/${id}/review`).send(body);

async function booked(consultant: Consultant, customer: Agent) {
  const [startAt] = await freeSlots(customer, consultant);
  const { booking } = (await book(customer, consultant, startAt!).expect(201)).body;
  return { id: booking.id as string, endAt: Date.parse(booking.endAt) };
}
/** Moves the clock to just after that moment. */
const goTo = (ms: number) => {
  ahead = ms - Date.now() + 1;
};

describe('reviewing a session', () => {
  it('works once, after the end, and shows up everywhere', async () => {
    const consultant = await openConsultant(ctx, 'rated@example.com');
    const [a, b] = [await newCustomer(), await newCustomer()];
    const first = await booked(consultant, a);
    const second = await booked(consultant, b);

    goTo(first.endAt - 1_000);
    expect((await review(a, first.id).expect(409)).body.error.code).toBe('NOT_COMPLETED');
    goTo(second.endAt);
    const mine = async () => (await a.get('/api/v1/bookings?view=history')).body.bookings[0];
    expect(await mine()).toMatchObject({ canReview: true, review: null });
    const saved = await review(a, first.id, { rating: 5, comment: '  Very clear.  ' }).expect(201);
    expect(saved.body.review).toMatchObject({ rating: 5, comment: 'Very clear.' });
    expect(await mine()).toMatchObject({ canReview: false, review: { rating: 5 } });
    expect((await review(a, first.id).expect(409)).body.error.code).toBe('ALREADY_REVIEWED');
    await review(b, second.id, { rating: 4, comment: '' }).expect(201);

    const rating = { average: 4.5, count: 2 };
    const profile = await request(ctx.app).get(`/api/v1/consultants/${consultant.id}`).expect(200);
    expect(profile.body.consultant.rating).toEqual(rating);
    const { consultants } = (await a.get('/api/v1/services/catalog').expect(200)).body;
    expect(consultants.find((c: { id: string }) => c.id === consultant.id).rating).toEqual(rating);

    const list = `/api/v1/consultants/${consultant.id}/reviews`;
    const { body } = await request(ctx.app).get(list).expect(200);
    expect(body).toMatchObject({ page: 1, limit: 20, total: 2 });
    expect(body.reviews.map((r: { comment: string }) => r.comment).sort()).toEqual([
      'Very clear.',
      null,
    ]);
    expect(body.reviews[0].author).toBe('Test'); // the account is called "Test User"
    expect(JSON.stringify(body)).not.toMatch(/User|@example/);
    expect((await request(ctx.app).get(`${list}?limit=1&page=2`)).body.reviews).toHaveLength(1);
  });

  it('accepts one of two reviews that arrive together', async () => {
    const consultant = await openConsultant(ctx, 'double@example.com');
    const customer = await newCustomer();
    const { id, endAt } = await booked(consultant, customer);
    goTo(endAt);
    const results = await Promise.all([review(customer, id), review(customer, id, { rating: 1 })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('is refused for the consultant, strangers, admins and cancelled sessions', async () => {
    const consultant = await openConsultant(ctx, 'self-praise@example.com');
    const customer = await newCustomer();
    const { id, endAt } = await booked(consultant, customer);
    const cancelled = await booked(consultant, customer);
    await customer.post(`/api/v1/bookings/${cancelled.id}/cancel`).expect(200);
    const { agent: admin } = await loggedInAdmin(ctx, 'review-admin@example.com');
    const stranger = await newCustomer();
    goTo(Math.max(endAt, cancelled.endAt));

    await review(consultant.agent, id).expect(403);
    await review(stranger, id).expect(404);
    await review(admin, id).expect(403);
    await request(ctx.app).post(`/api/v1/bookings/${id}/review`).send({ rating: 5 }).expect(401);
    const res = await review(customer, cancelled.id).expect(409);
    expect(res.body.error.code).toBe('NOT_COMPLETED');
  });

  it('checks the stars and the length of the text', async () => {
    const consultant = await openConsultant(ctx, 'limits@example.com');
    const customer = await newCustomer();
    const { id, endAt } = await booked(consultant, customer);
    goTo(endAt);
    for (const bad of [{}, { rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: '5' }]) {
      await review(customer, id, bad).expect(400);
    }
    await review(customer, id, { rating: 5, comment: 'x'.repeat(1001) }).expect(400);
  });
});

describe('reading reviews', () => {
  it('is an empty list at first and hidden with the consultant', async () => {
    const consultant = await openConsultant(ctx, 'no-reviews@example.com');
    const list = `/api/v1/consultants/${consultant.id}/reviews`;
    const { body } = await request(ctx.app).get(list).expect(200);
    expect(body).toEqual({ reviews: [], page: 1, limit: 20, total: 0 });
    const profile = await request(ctx.app).get(`/api/v1/consultants/${consultant.id}`);
    expect(profile.body.consultant.rating).toEqual({ average: null, count: 0 });
    const { agent: admin } = await loggedInAdmin(ctx, 'hide-admin@example.com');
    await admin.post(`/api/v1/admin/users/${consultant.id}/suspend`).expect(204);
    await request(ctx.app).get(list).expect(404);
  });
});
