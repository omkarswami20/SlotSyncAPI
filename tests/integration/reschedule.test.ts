import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  book,
  DAY_QUERY,
  freeSlots,
  openConsultant,
  reschedule,
  type Agent,
} from '../booking-helpers.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';

let ctx: TestContext;
let time = Date.now();
beforeAll(async () => {
  ctx = await createTestContext({}, { clock: () => time });
});
afterAll(async () => {
  await ctx.cleanup();
});

let people = 0;
const newCustomer = async () => (await signedUpAgent(ctx, `mover-${++people}@example.com`)).agent;

/** A consultant, a customer and a booking at the first of four free times. */
async function booked(name: string) {
  const consultant = await openConsultant(ctx, `${name}@example.com`);
  const customer = await newCustomer();
  const times = await freeSlots(customer, consultant);
  const res = await book(customer, consultant, times[0]!).expect(201);
  return { consultant, customer, times, id: res.body.booking.id as string };
}

const startOf = async (agent: Agent, id: string) => {
  const res = await agent.get('/api/v1/bookings').expect(200);
  return (res.body.bookings as { id: string; startAt: string }[]).find((b) => b.id === id)?.startAt;
};

describe('reschedule', () => {
  it('moves the booking for either side, frees the old time and keeps the price', async () => {
    const { consultant, customer, times, id } = await booked('either-side');
    const res = await reschedule(customer, id, times[1]!).expect(200);
    expect(res.body.booking).toMatchObject({ id, startAt: times[1], status: 'confirmed' });
    expect(Date.parse(res.body.booking.endAt) - Date.parse(times[1]!)).toBe(60 * 60_000);
    expect(await freeSlots(customer, consultant)).toEqual([times[0], times[2], times[3]]);

    await reschedule(consultant.agent, id, times[0]!).expect(200);
    expect(await startOf(customer, id)).toBe(times[0]);
  });

  it('refuses times that were never a slot and leaves the booking alone', async () => {
    const { customer, times, id } = await booked('refused');
    const at = (ms: number) => new Date(Date.parse(times[0]!) + ms).toISOString();
    const code = async (startAt: string, status: number) =>
      (await reschedule(customer, id, startAt).expect(status)).body.error.code;

    expect(await code(at(15 * 60_000), 422)).toBe('INVALID_SLOT'); // off the grid
    expect(await code(times[0]!, 422)).toBe('INVALID_SLOT'); // where it already is
    expect(await code('2020-01-06T09:00:00.000Z', 422)).toBe('INVALID_SLOT');
    expect(await code(at(100 * 86_400_000), 422)).toBe('TOO_FAR_AHEAD');
    expect(await code('tomorrow', 400)).toBe('VALIDATION_ERROR');
    expect(await startOf(customer, id)).toBe(times[0]);
  });

  it('refuses a time when the consultant or the customer is busy', async () => {
    const { consultant, customer, times, id } = await booked('busy-a');
    await book(await newCustomer(), consultant, times[1]!).expect(201);
    const taken = await reschedule(customer, id, times[1]!).expect(409);
    expect(taken.body.error.code).toBe('SLOT_TAKEN');

    const other = await openConsultant(ctx, 'busy-b@example.com');
    await book(customer, other, times[2]!).expect(201);
    const mine = await reschedule(customer, id, times[2]!).expect(409);
    expect(mine.body.error).toMatchObject({ code: 'CUSTOMER_BUSY', message: /^You already/ });
    const theirs = await reschedule(consultant.agent, id, times[2]!).expect(409);
    expect(theirs.body.error.message).toMatch(/^The customer already/);

    expect(await startOf(customer, id)).toBe(times[0]);
  });

  it('lets one of two people who move to the same slot at once win', async () => {
    const a = await booked('race');
    const second = await newCustomer();
    const b = await book(second, a.consultant, a.times[1]!).expect(201);
    const results = await Promise.all([
      reschedule(a.customer, a.id, a.times[2]!),
      reschedule(second, b.body.booking.id, a.times[2]!),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('SLOT_TAKEN');
    const starts = [
      await startOf(a.customer, a.id),
      await startOf(second, b.body.booking.id as string),
    ];
    // The winner moved and the loser is still where it was.
    expect(starts).toContain(a.times[2]);
    expect(starts.some((s) => s === a.times[0] || s === a.times[1])).toBe(true);
  });

  it('is guarded by the database itself, but may overlap its own old time', async () => {
    const { consultant, customer, times, id } = await booked('db-move');
    const other = await openConsultant(ctx, 'db-move-other@example.com');
    await book(await newCustomer(), consultant, times[1]!).expect(201);
    await book(customer, other, times[2]!).expect(201);
    const move = (start: number) =>
      ctx.db.execute({
        sql: 'UPDATE bookings SET start_at = ?, end_at = ? WHERE id = ?',
        args: [start, start + 60 * 60_000, id],
      });
    await expect(move(Date.parse(times[1]!))).rejects.toThrow(/SLOT_TAKEN/);
    await expect(move(Date.parse(times[2]!))).rejects.toThrow(/CUSTOMER_BUSY/);
    await move(Date.parse(times[0]!) - 30 * 60_000);
  });

  it('refuses strangers, cancelled bookings and sessions that have started', async () => {
    const { customer, times, id } = await booked('closed');
    await reschedule(await newCustomer(), id, times[1]!).expect(404);
    const { agent: admin } = await loggedInAdmin(ctx, 'move-admin@example.com');
    await reschedule(admin, id, times[1]!).expect(403);

    const realTime = time;
    time = Date.parse(times[0]!);
    await reschedule(customer, id, times[1]!).expect(403);
    time = realTime;

    await customer.post(`/api/v1/bookings/${id}/cancel`).expect(200);
    const res = await reschedule(customer, id, times[1]!).expect(409);
    expect(res.body.error.code).toBe('ALREADY_CANCELLED');
  });
});

describe('times a booking can move to', () => {
  it('are shown to both sides, without the current time or times when either is busy', async () => {
    const { consultant, customer, times, id } = await booked('move-list');
    const other = await openConsultant(ctx, 'move-list-other@example.com');
    await book(customer, other, times[1]!).expect(201);
    for (const agent of [customer, consultant.agent]) {
      const res = await agent.get(`/api/v1/bookings/${id}/slots?${DAY_QUERY}`).expect(200);
      const starts = (res.body.slots as { startAt: string }[]).map((s) => s.startAt);
      expect(starts).toEqual([times[2], times[3]]);
    }
    await (await newCustomer()).get(`/api/v1/bookings/${id}/slots?${DAY_QUERY}`).expect(404);
    await customer.get(`/api/v1/bookings/${id}/slots`).expect(400);
  });
});
