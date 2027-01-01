import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, formatLocalDate } from '../../src/common/time.ts';
import {
  approvedConsultant,
  createTestContext,
  signedUpAgent,
  type TestContext,
} from '../helpers.ts';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.cleanup();
});

const today = new Date();
const tomorrow = addDays(
  { year: today.getUTCFullYear(), month: today.getUTCMonth() + 1, day: today.getUTCDate() },
  1,
);
const FROM = formatLocalDate(addDays(tomorrow, 0));
const TO = formatLocalDate(addDays(tomorrow, 2));

/** A consultant open every day 09:00-12:00 Kolkata time with one 60 minute service. */
async function setup(email: string) {
  const consultant = await approvedConsultant(ctx, email);
  const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    start: '09:00',
    end: '12:00',
  }));
  await consultant.agent
    .put('/api/v1/availability/mine')
    .send({ timezone: 'Asia/Kolkata', rules: everyDay })
    .expect(200);
  const svc = await consultant.agent
    .post('/api/v1/services')
    .send({ name: 'Career call', durationMinutes: 60 })
    .expect(201);
  return { ...consultant, serviceId: svc.body.service.id as string };
}

const slotsUrl = (consultantId: string, serviceId: string) =>
  `/api/v1/bookings/slots?consultantId=${consultantId}&serviceId=${serviceId}&from=${FROM}&to=${TO}`;

describe('availability and services', () => {
  it('only consultants manage them', async () => {
    const { agent } = await signedUpAgent(ctx, 'plain@example.com');
    await agent.put('/api/v1/availability/mine').send({ timezone: 'UTC', rules: [] }).expect(403);
    await agent.post('/api/v1/services').send({ name: 'X', durationMinutes: 30 }).expect(403);
  });

  it('validates time zone, overlaps and durations', async () => {
    const c = await approvedConsultant(ctx, 'validate@example.com');
    const put = (body: object) => c.agent.put('/api/v1/availability/mine').send(body);
    await put({ timezone: 'Mars/Base', rules: [] }).expect(400);
    await put({
      timezone: 'UTC',
      rules: [
        { weekday: 1, start: '09:00', end: '12:00' },
        { weekday: 1, start: '11:00', end: '13:00' },
      ],
    }).expect(400);
    await put({ timezone: 'UTC', rules: [{ weekday: 1, start: '12:00', end: '09:00' }] }).expect(
      400,
    );
    await c.agent.post('/api/v1/services').send({ name: 'Odd', durationMinutes: 17 }).expect(400);
  });

  it('stores and returns the schedule', async () => {
    const c = await approvedConsultant(ctx, 'schedule@example.com');
    const rules = [{ weekday: 2, start: '10:00', end: '14:30' }];
    await c.agent
      .put('/api/v1/availability/mine')
      .send({ timezone: 'Europe/Berlin', rules })
      .expect(200);
    const res = await c.agent.get('/api/v1/availability/mine').expect(200);
    expect(res.body).toEqual({ timezone: 'Europe/Berlin', rules });
  });
});

describe('booking flow', () => {
  it('lists slots, books one, hides it, and frees it again on cancel', async () => {
    const c = await setup('flow-consultant@example.com');
    const { agent: customer } = await signedUpAgent(ctx, 'flow-customer@example.com');

    const catalog = await customer.get('/api/v1/services/catalog').expect(200);
    expect(catalog.body.consultants.some((x: { id: string }) => x.id === c.id)).toBe(true);

    const before = await customer.get(slotsUrl(c.id, c.serviceId)).expect(200);
    expect(before.body.timezone).toBe('Asia/Kolkata');
    expect(before.body.slots.length).toBe(9); // 3 slots/day x 3 days
    expect(before.body.bookableDates).toHaveLength(3);
    expect(before.body.bookableDates).toEqual(expect.arrayContaining([FROM, TO]));
    const slot = before.body.slots[0] as { startAt: string; endAt: string };

    const booked = await customer
      .post('/api/v1/bookings')
      .send({ serviceId: c.serviceId, startAt: slot.startAt })
      .expect(201);
    expect(booked.body.booking).toMatchObject({
      startAt: slot.startAt,
      endAt: slot.endAt,
      status: 'confirmed',
    });

    const after = await customer.get(slotsUrl(c.id, c.serviceId)).expect(200);
    expect(after.body.slots.length).toBe(8);

    // both sides see it
    expect((await customer.get('/api/v1/bookings').expect(200)).body.bookings).toHaveLength(1);
    expect((await c.agent.get('/api/v1/bookings').expect(200)).body.bookings).toHaveLength(1);

    await customer.post(`/api/v1/bookings/${booked.body.booking.id}/cancel`).expect(200);
    const freed = await customer.get(slotsUrl(c.id, c.serviceId)).expect(200);
    expect(freed.body.slots.length).toBe(9);
    const again = await customer
      .post(`/api/v1/bookings/${booked.body.booking.id}/cancel`)
      .expect(409);
    expect(again.body.error.code).toBe('ALREADY_CANCELLED');
  });

  it('refuses a start time that is not a real slot', async () => {
    const c = await setup('invalid-slot@example.com');
    const { agent: customer } = await signedUpAgent(ctx, 'invalid-slot-customer@example.com');
    const slots = (await customer.get(slotsUrl(c.id, c.serviceId))).body.slots as {
      startAt: string;
    }[];
    const off = new Date(Date.parse(slots[0]!.startAt) + 15 * 60_000).toISOString(); // 15 min off-grid
    const res = await customer
      .post('/api/v1/bookings')
      .send({ serviceId: c.serviceId, startAt: off })
      .expect(422);
    expect(res.body.error.code).toBe('INVALID_SLOT');
    const past = '2020-01-06T04:00:00.000Z';
    await customer
      .post('/api/v1/bookings')
      .send({ serviceId: c.serviceId, startAt: past })
      .expect(422);
  });

  it('lets exactly one of two simultaneous requests win the same slot', async () => {
    const c = await setup('race-consultant@example.com');
    const a = (await signedUpAgent(ctx, 'race-a@example.com')).agent;
    const b = (await signedUpAgent(ctx, 'race-b@example.com')).agent;
    const slots = (await a.get(slotsUrl(c.id, c.serviceId))).body.slots as { startAt: string }[];
    const body = { serviceId: c.serviceId, startAt: slots[0]!.startAt };

    const results = await Promise.all([
      a.post('/api/v1/bookings').send(body),
      b.post('/api/v1/bookings').send(body),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409].sort());
    const loser = results.find((r) => r.status === 409)!;
    expect(loser.body.error.code).toBe('SLOT_TAKEN');

    const mine = await c.agent.get('/api/v1/bookings').expect(200);
    expect(mine.body.bookings).toHaveLength(1);
  });

  it('enforces the guard in the database itself, not only in the service', async () => {
    const c = await setup('db-guard@example.com');
    const { user } = await signedUpAgent(ctx, 'db-guard-customer@example.com');
    // A second customer, so that only the consultant guard can fire for b2.
    const { user: other } = await signedUpAgent(ctx, 'db-guard-other@example.com');
    const insert = (id: string, start: number, end: number, customerId = user.id) =>
      ctx.db.execute({
        sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at, status, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 'confirmed', 0)`,
        args: [id, c.id, customerId, c.serviceId, start, end],
      });
    await insert('b1', 1_000, 2_000);
    await expect(insert('b2', 1_500, 2_500, other.id)).rejects.toThrow(/SLOT_TAKEN/); // overlap
    await insert('b3', 2_000, 3_000); // back to back is fine
  });

  it('does not let one customer hold two sessions at the same time', async () => {
    const first = await setup('busy-one@example.com');
    const second = await setup('busy-two@example.com');
    const { agent: customer } = await signedUpAgent(ctx, 'busy-customer@example.com');
    const slots = (await customer.get(slotsUrl(first.id, first.serviceId))).body.slots as {
      startAt: string;
    }[];
    const book = (serviceId: string, startAt: string) =>
      customer.post('/api/v1/bookings').send({ serviceId, startAt });

    // Both requests arrive together: the database lets exactly one through.
    const results = await Promise.all([
      book(first.serviceId, slots[0]!.startAt),
      book(second.serviceId, slots[0]!.startAt),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('CUSTOMER_BUSY');
    // The next hour is free for the same customer.
    await book(second.serviceId, slots[1]!.startAt).expect(201);
  });

  it('blocks booking yourself, other people cancelling, and unauthenticated use', async () => {
    const c = await setup('rules-consultant@example.com');
    const { agent: customer } = await signedUpAgent(ctx, 'rules-customer@example.com');
    const { agent: stranger } = await signedUpAgent(ctx, 'rules-stranger@example.com');
    const slot = (await customer.get(slotsUrl(c.id, c.serviceId))).body.slots[0] as {
      startAt: string;
    };

    const self = await c.agent
      .post('/api/v1/bookings')
      .send({ serviceId: c.serviceId, startAt: slot.startAt })
      .expect(409);
    expect(self.body.error.code).toBe('CANNOT_BOOK_SELF');

    const booked = await customer
      .post('/api/v1/bookings')
      .send({ serviceId: c.serviceId, startAt: slot.startAt })
      .expect(201);
    await stranger.post(`/api/v1/bookings/${booked.body.booking.id}/cancel`).expect(404);
    await request(ctx.app).get('/api/v1/bookings').expect(401);
    // the consultant side may cancel
    await c.agent.post(`/api/v1/bookings/${booked.body.booking.id}/cancel`).expect(200);
  });

  it('rejects a bad slot query', async () => {
    const c = await setup('query@example.com');
    const { agent } = await signedUpAgent(ctx, 'query-customer@example.com');
    await agent
      .get(
        `/api/v1/bookings/slots?consultantId=${c.id}&serviceId=${c.serviceId}&from=${TO}&to=${FROM}`,
      )
      .expect(400);
    await agent
      .get(
        `/api/v1/bookings/slots?consultantId=${c.id}&serviceId=${c.serviceId}&from=2026-01-01&to=2026-06-01`,
      )
      .expect(400);
    await agent.get('/api/v1/bookings/slots?consultantId=x').expect(400);
  });
});

describe('session housekeeping', () => {
  it('prunes expired sessions and keeps live ones', async () => {
    const { user } = await signedUpAgent(ctx, 'prune@example.com');
    await ctx.db.execute({
      sql: "INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES ('old', ?, 1, 0)",
      args: [user.id],
    });
    const { AuthRepository } = await import('../../src/modules/auth/auth.repository.ts');
    expect(await new AuthRepository(ctx.db).deleteExpiredSessions()).toBe(1);
    const left = await ctx.db.execute({
      sql: 'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?',
      args: [user.id],
    });
    expect(Number(left.rows[0]!.n)).toBe(1);
  });
});
