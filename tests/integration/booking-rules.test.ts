import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  book,
  freeSlots,
  openConsultant,
  reschedule,
  type Consultant,
} from '../booking-helpers.ts';
import {
  approvedConsultant,
  createTestContext,
  signedUpAgent,
  type TestContext,
} from '../helpers.ts';

const URL = '/api/v1/availability/settings';
const MINUTE = 60_000;
let ctx: TestContext;
let ahead = 0;
beforeAll(async () => {
  ctx = await createTestContext({}, { clock: () => Date.now() + ahead });
});
afterAll(async () => {
  await ctx.cleanup();
});

let people = 0;
const newCustomer = async () => await signedUpAgent(ctx, `guest-${++people}@example.com`);
const clocks = (times: string[]) => times.map((t) => t.slice(11, 16));

/** Open 09:00-13:00 with a 60 minute service and a 45 minute one. */
async function withRules(name: string, rules: { bufferMinutes: number; minNoticeMinutes: number }) {
  const consultant = await openConsultant(ctx, `${name}@example.com`);
  await consultant.agent.put(URL).send(rules).expect(200, rules);
  const res = await consultant.agent
    .post('/api/v1/services')
    .send({ name: 'Short call', durationMinutes: 45 })
    .expect(201);
  const short: Consultant = { ...consultant, serviceId: res.body.service.id as string };
  return { consultant, short };
}
const quarter = { bufferMinutes: 15, minNoticeMinutes: 0 };

describe('booking rules of a consultant', () => {
  it('are zero at first, can be saved before the time zone, and survive a new schedule', async () => {
    const { agent } = await approvedConsultant(ctx, 'fresh@example.com');
    await agent.get(URL).expect(200, { bufferMinutes: 0, minNoticeMinutes: 0 });
    const rules = { bufferMinutes: 30, minNoticeMinutes: 60 };
    await agent.put(URL).send(rules).expect(200, rules);
    const mine = '/api/v1/availability/mine';
    await agent.get(mine).expect(200, { timezone: null, rules: [] });
    await agent.put(mine).send({ timezone: 'UTC', rules: [] }).expect(200);
    await agent.get(URL).expect(200, rules);
  });

  it('refuse odd values and other roles', async () => {
    const { agent } = await approvedConsultant(ctx, 'odd@example.com');
    for (const bad of [
      { bufferMinutes: 7, minNoticeMinutes: 0 },
      { bufferMinutes: 125, minNoticeMinutes: 0 },
      { bufferMinutes: 0, minNoticeMinutes: -1 },
      { bufferMinutes: 0, minNoticeMinutes: 20_161 },
      { bufferMinutes: 0 },
    ]) {
      await agent.put(URL).send(bad).expect(400);
    }
    const { agent: customer } = await newCustomer();
    await customer.get(URL).expect(403);
    await customer.put(URL).send(quarter).expect(403);
  });
});

describe('buffer', () => {
  it('keeps time free on both sides of a session', async () => {
    const { consultant, short } = await withRules('gap', quarter);
    const { agent: customer } = await newCustomer();
    const times = await freeSlots(customer, consultant);
    expect(clocks(times)).toEqual(['09:00', '10:15', '11:30']);
    await book(customer, consultant, times[1]!).expect(201); // 10:15-11:15
    const { agent: other } = await newCustomer();
    // Of 09:00, 10:00, 11:00 and 12:00 only these two leave 15 minutes free.
    expect(clocks(await freeSlots(other, short))).toEqual(['09:00', '12:00']);
  });

  it('is not asked from the customer', async () => {
    const { consultant } = await withRules('gap-host', quarter);
    const neighbour = await openConsultant(ctx, 'neighbour@example.com');
    const { agent: customer } = await newCustomer();
    const [first, second] = await freeSlots(customer, neighbour); // 09:00 and 10:00
    await book(customer, neighbour, second!).expect(201);
    expect(await freeSlots(customer, consultant)).toContain(first); // ends at 10:00 sharp
    await book(customer, consultant, first!).expect(201);
  });

  it('lets one of two bookings that are too close win', async () => {
    const { consultant, short } = await withRules('gap-race', quarter);
    const [{ agent: a }, { agent: b }] = [await newCustomer(), await newCustomer()];
    const nine = (await freeSlots(a, consultant))[0]!;
    const ten = (await freeSlots(b, short))[1]!;
    const results = await Promise.all([book(a, consultant, nine), book(b, short, ten)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('SLOT_TAKEN');
  });

  it('holds when two bookings move next to each other at once', async () => {
    const { consultant, short } = await withRules('gap-move', {
      bufferMinutes: 0,
      minNoticeMinutes: 0,
    });
    const [{ agent: a }, { agent: b }] = [await newCustomer(), await newCustomer()];
    const hours = await freeSlots(a, consultant); // 09:00, 10:00, 11:00, 12:00
    const first = (await book(a, consultant, hours[2]!).expect(201)).body.booking.id as string;
    const late = (await freeSlots(b, short)).at(-1)!; // 12:00
    const second = (await book(b, short, late).expect(201)).body.booking.id as string;

    await consultant.agent.put(URL).send(quarter).expect(200);
    const ten = new Date(Date.parse(hours[0]!) + 60 * MINUTE).toISOString();
    const results = await Promise.all([
      reschedule(a, first, hours[0]!), // 09:00-10:00
      reschedule(b, second, ten), // 10:00-10:45
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('is guarded by the database itself, for a new and for a moved booking', async () => {
    const { consultant } = await withRules('gap-db', quarter);
    const { agent: customer } = await newCustomer();
    const [nine, second, third] = await freeSlots(customer, consultant);
    await book(customer, consultant, nine!).expect(201);
    const { user: other } = await newCustomer();
    const insert = (startAt: number) => {
      const id = randomUUID();
      return ctx.db
        .execute({
          sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at,
                                      created_at) VALUES (?, ?, ?, ?, ?, ?, 0)`,
          args: [
            ...[id, consultant.id, other.id, consultant.serviceId],
            ...[startAt, startAt + 30 * MINUTE],
          ],
        })
        .then(() => id);
    };
    const tooClose = Date.parse(second!) - MINUTE; // 14 minutes after the session before it
    await expect(insert(tooClose)).rejects.toThrow(/SLOT_TAKEN/);
    const id = await insert(Date.parse(third!));
    const move = (startAt: number) =>
      ctx.db.execute({
        sql: 'UPDATE bookings SET start_at = ?, end_at = ? WHERE id = ?',
        args: [startAt, startAt + 30 * MINUTE, id],
      });
    await expect(move(tooClose)).rejects.toThrow(/SLOT_TAKEN/);
    await move(Date.parse(second!)); // exactly 15 minutes is enough
  });
});

describe('minimum notice', () => {
  const book2h = { bufferMinutes: 0, minNoticeMinutes: 120 };
  const at = (iso: string, minutesBefore: number) => {
    ahead = Date.parse(iso) - minutesBefore * MINUTE - Date.now();
  };

  it('hides near times, for booking and for moving', async () => {
    const { consultant } = await withRules('notice', book2h);
    const { agent: customer } = await newCustomer();
    const times = await freeSlots(customer, consultant);
    const { id } = (await book(customer, consultant, times[3]!).expect(201)).body.booking;
    at(times[0]!, 119);
    try {
      expect(await freeSlots(customer, consultant)).toEqual([times[1], times[2]]);
      const res = await book(customer, consultant, times[0]!).expect(422);
      expect(res.body.error).toMatchObject({
        code: 'TOO_SOON',
        message: 'This consultant must be booked at least 2 hours ahead.',
      });
      const moved = await reschedule(customer, id, times[0]!).expect(422);
      expect(moved.body.error.code).toBe('TOO_SOON');
      at(times[0]!, 121);
      await reschedule(customer, id, times[0]!).expect(200);
    } finally {
      ahead = 0;
    }
  });
});
