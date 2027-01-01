import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openConsultant, type Agent, type Consultant } from '../booking-helpers.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';

const EARNINGS = '/api/v1/consultants/me/earnings';
const HOUR = 3_600_000;
const NOW = Date.UTC(2031, 2, 10, 12);
let ctx: TestContext;
let consultant: Consultant;
let customer: Agent;
let customerId: string;

/** A session at that time, for 500 rupees of which the platform takes 50.05. */
async function session(
  c: Consultant,
  startAt: number,
  serviceId = c.serviceId,
  status = 'confirmed',
) {
  await ctx.db.execute({
    sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at,
                                status, price_paise, commission_paise, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 50000, 5005, 0)`,
    args: [randomUUID(), c.id, customerId, serviceId, startAt, startAt + HOUR, status],
  });
}

beforeAll(async () => {
  ctx = await createTestContext({}, { clock: () => NOW });
  const guest = await signedUpAgent(ctx, 'payer@example.com');
  customer = guest.agent;
  customerId = guest.user.id;
  await customer.patch('/api/v1/auth/me').send({ fullName: '=1+1 "Asha"' }).expect(200);
  consultant = await openConsultant(ctx, 'earner@example.com', 'Asia/Kolkata');
  const extra = await consultant.agent
    .post('/api/v1/services')
    .send({ name: 'Short call', durationMinutes: 60, priceInr: 500 })
    .expect(201);
  await session(consultant, Date.UTC(2030, 11, 31, 18)); // 23:30 on 31 December in India
  await session(consultant, Date.UTC(2030, 11, 31, 19)); // 00:30 on 1 January in India
  await session(consultant, Date.UTC(2031, 0, 31, 20), extra.body.service.id); // 1 February
  await session(consultant, Date.UTC(2031, 1, 2, 9));
  await session(consultant, Date.UTC(2031, 1, 3, 9), undefined, 'cancelled');
  await session(consultant, NOW - HOUR / 2); // still running
  await session(consultant, NOW + 48 * HOUR);
});
afterAll(async () => {
  await ctx.cleanup();
});

const money = (sessions: number) => ({
  sessions,
  grossInr: 500 * sessions,
  commissionInr: (5005 * sessions) / 100,
  netInr: (44995 * sessions) / 100,
});

describe('earnings', () => {
  it('adds up finished sessions by month and service, in the time zone of the consultant', async () => {
    const { body } = await consultant.agent.get(EARNINGS).expect(200);
    expect(body).toMatchObject({
      year: 2031,
      timezone: 'Asia/Kolkata',
      years: [2031, 2030],
      earned: money(3),
      upcoming: money(2), // one is still running
      months: [
        { month: '2031-01', ...money(1) },
        { month: '2031-02', ...money(2) },
      ],
      services: [
        { id: consultant.serviceId, name: 'Career call', ...money(2) },
        { name: 'Short call', ...money(1) },
      ],
    });
    const last = await consultant.agent.get(`${EARNINGS}?year=2030`).expect(200);
    expect(last.body).toMatchObject({ year: 2030, earned: money(1), upcoming: money(0) });
    expect(last.body.months).toEqual([{ month: '2030-12', ...money(1) }]);
  });

  it('exports the same sessions, with names that cannot run as formulas', async () => {
    const res = await consultant.agent
      .get(`${EARNINGS}.csv?year=2031`)
      .expect(200)
      .expect('Content-Type', /^text\/csv/)
      .expect('Content-Disposition', 'attachment; filename=slotsync-earnings-2031.csv');
    const lines = res.text.replace('\uFEFF', '').trimEnd().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe('"Date","Start","Service","Customer","Fee INR","Platform INR","You INR"');
    expect(lines[1]).toBe(`"2031-01-01","00:30","Career call","'=1+1 ""Asha""",500,50.05,449.95`);
  });

  it('is empty for a new consultant, and never shows the money of others', async () => {
    const fresh = await openConsultant(ctx, 'fresh@example.com');
    const { body } = await fresh.agent.get(EARNINGS).expect(200);
    expect(body).toMatchObject({ years: [2031], earned: money(0), months: [], services: [] });
    expect((await fresh.agent.get(`${EARNINGS}.csv`)).text.trimEnd().split('\r\n')).toHaveLength(1);
  });

  it('is for consultants only, with a sensible year', async () => {
    const { agent: admin } = await loggedInAdmin(ctx);
    for (const path of [EARNINGS, `${EARNINGS}.csv`]) {
      await customer.get(path).expect(403);
      await admin.get(path).expect(403);
      await request(ctx.app).get(path).expect(401);
      await consultant.agent.get(`${path}?year=last`).expect(400);
    }
  });
});
