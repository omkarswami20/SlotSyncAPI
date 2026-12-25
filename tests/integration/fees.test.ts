import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, formatLocalDate } from '../../src/common/time.ts';
import {
  approvedConsultant,
  createTestContext,
  loggedInAdmin,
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

const now = new Date();
const day = addDays(
  { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate() },
  2,
);

describe('fees and commission', () => {
  it('keeps 6% for the platform and freezes the amounts on the booking', async () => {
    const consultant = await approvedConsultant(ctx, 'paid@example.com');
    await consultant.agent
      .put('/api/v1/availability/mine')
      .send({
        timezone: 'UTC',
        rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '09:00', end: '12:00' })),
      })
      .expect(200);
    const service = (
      await consultant.agent
        .post('/api/v1/services')
        .send({ name: 'Paid call', durationMinutes: 60, priceInr: 999 })
        .expect(201)
    ).body.service;
    expect(service.priceInr).toBe(999);
    expect((await consultant.agent.get('/api/v1/services/mine')).body.commissionPercent).toBe(6);

    const { agent: customer } = await signedUpAgent(ctx, 'payer@example.com');
    const date = formatLocalDate(day);
    const slot = (
      await customer.get(
        `/api/v1/bookings/slots?consultantId=${consultant.id}&serviceId=${service.id}&from=${date}&to=${date}`,
      )
    ).body.slots[0] as { startAt: string };
    const booked = (
      await customer
        .post('/api/v1/bookings')
        .send({ serviceId: service.id, startAt: slot.startAt })
        .expect(201)
    ).body.booking;
    // The customer sees what they pay, not the platform's cut.
    expect(booked.priceInr).toBe(999);
    expect(booked.commissionInr).toBeUndefined();

    const mine = (await consultant.agent.get('/api/v1/bookings')).body.bookings[0];
    expect(mine).toMatchObject({ priceInr: 999, commissionInr: 59.94, earningsInr: 939.06 });

    const { agent: admin } = await loggedInAdmin(ctx);
    const totals = (await admin.get('/api/v1/bookings/platform-earnings').expect(200)).body;
    expect(totals).toEqual({ bookings: 1, grossInr: 999, commissionInr: 59.94 });
    await customer.get('/api/v1/bookings/platform-earnings').expect(403);

    // Cancelled bookings earn nothing.
    await customer.post(`/api/v1/bookings/${booked.id}/cancel`).expect(200);
    expect((await admin.get('/api/v1/bookings/platform-earnings')).body.commissionInr).toBe(0);
  });

  it('rejects a negative or fractional price', async () => {
    const consultant = await approvedConsultant(ctx, 'badprice@example.com');
    for (const priceInr of [-1, 10.5]) {
      await consultant.agent
        .post('/api/v1/services')
        .send({ name: 'Call', durationMinutes: 30, priceInr })
        .expect(400);
    }
  });
});
