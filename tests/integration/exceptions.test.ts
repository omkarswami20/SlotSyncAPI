import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  book,
  freeSlots,
  openConsultant,
  reschedule,
  SLOT_DAY,
  type Agent,
} from '../booking-helpers.ts';
import {
  approvedConsultant,
  createTestContext,
  signedUpAgent,
  type TestContext,
} from '../helpers.ts';

const URL = '/api/v1/availability/exceptions';
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.cleanup();
});

let people = 0;
const newCustomer = async () => (await signedUpAgent(ctx, `guest-${++people}@example.com`)).agent;
const save = (agent: Agent, hours: { start: string; end: string }[], date = SLOT_DAY) =>
  agent.post(URL).send({ date, hours });
const clocks = (times: string[]) => times.map((t) => t.slice(11, 16));

describe('a changed day', () => {
  it('can be blocked and opened again', async () => {
    const consultant = await openConsultant(ctx, 'blocker@example.com');
    const customer = await newCustomer();
    const before = await freeSlots(customer, consultant);
    expect(before).toHaveLength(4);

    const res = await save(consultant.agent, []).expect(201);
    expect(res.body.exception).toMatchObject({ date: SLOT_DAY, hours: [], conflicts: [] });
    expect(await freeSlots(customer, consultant)).toEqual([]);
    const refused = await book(customer, consultant, before[0]!).expect(422);
    expect(refused.body.error.code).toBe('INVALID_SLOT');

    await consultant.agent.delete(`${URL}/${res.body.exception.id}`).expect(204);
    expect(await freeSlots(customer, consultant)).toEqual(before);
    await consultant.agent.delete(`${URL}/${res.body.exception.id}`).expect(404);
  });

  it('can have other hours, and saving it again replaces them', async () => {
    const consultant = await openConsultant(ctx, 'other-hours@example.com');
    const customer = await newCustomer();
    await save(consultant.agent, [
      { start: '20:00', end: '22:00' },
      { start: '15:00', end: '16:00' },
    ]).expect(201);
    expect(clocks(await freeSlots(customer, consultant))).toEqual(['15:00', '20:00', '21:00']);

    await save(consultant.agent, [{ start: '10:30', end: '11:30' }]).expect(201);
    const times = await freeSlots(customer, consultant);
    expect(clocks(times)).toEqual(['10:30']);
    await book(customer, consultant, times[0]!).expect(201);
    const { body } = await consultant.agent.get(URL).expect(200);
    expect(body).toMatchObject({ total: 1, page: 1, limit: 20 });
    expect(body.exceptions[0].hours).toEqual([{ start: '10:30', end: '11:30' }]);
    const hours = await ctx.db.execute('SELECT COUNT(*) AS n FROM availability_exception_hours');
    expect(Number(hours.rows[0]!.n)).toBe(1); // the replaced ones are gone
  });

  it("uses the consultant's own calendar date", async () => {
    // 09:00-13:00 in Kiritimati (UTC+14) is the evening before in UTC.
    const consultant = await openConsultant(ctx, 'far-east@example.com', 'Pacific/Kiritimati');
    const customer = await newCustomer();
    const times = await freeSlots(customer, consultant);
    expect(times[0]!.slice(0, 10) < SLOT_DAY).toBe(true);
    await book(customer, consultant, times[0]!).expect(201);
    const res = await save(consultant.agent, []).expect(201);
    expect(res.body.exception.conflicts).toMatchObject([{ startAt: times[0] }]);
    expect(await freeSlots(customer, consultant)).toEqual([]);
  });
});

describe('sessions that were already booked', () => {
  it('stay, and are reported until they are moved or cancelled', async () => {
    const consultant = await openConsultant(ctx, 'booked-day@example.com');
    const customer = await newCustomer();
    const times = await freeSlots(customer, consultant);
    const first = (await book(customer, consultant, times[0]!).expect(201)).body.booking;
    const last = (await book(customer, consultant, times[3]!).expect(201)).body.booking;

    const res = await save(consultant.agent, [{ start: '11:00', end: '13:00' }]).expect(201);
    expect(res.body.exception.conflicts).toEqual([
      {
        bookingId: first.id,
        customerName: 'Test User',
        serviceName: 'Career call',
        startAt: first.startAt,
        endAt: first.endAt,
      },
    ]);
    const mine = (await customer.get('/api/v1/bookings?view=upcoming').expect(200)).body.bookings;
    expect(mine.map((b: { id: string }) => b.id)).toEqual([first.id, last.id]);

    await reschedule(customer, first.id, times[2]!).expect(200);
    const list = await consultant.agent.get(URL).expect(200);
    expect(list.body.exceptions[0].conflicts).toEqual([]);
  });
});

describe('who and what is refused', () => {
  it('checks dates and hours', async () => {
    const { agent } = await openConsultant(ctx, 'checks@example.com');
    const nine = { start: '09:00', end: '12:00' };
    await save(agent, [nine, { start: '11:00', end: '13:00' }]).expect(400);
    await save(agent, [{ start: '12:00', end: '12:00' }]).expect(400);
    await save(agent, [], '2027-02-30').expect(400);
    const past = await save(agent, [], '2020-01-06').expect(400);
    expect(past.body.error.details[0].field).toBe('date');
    await save(agent, [], '2999-01-01').expect(400);
    await agent.post(URL).send({ date: SLOT_DAY }).expect(400);
  });

  it('needs a time zone first', async () => {
    const { agent } = await approvedConsultant(ctx, 'no-zone@example.com');
    const res = await save(agent, []).expect(409);
    expect(res.body.error.code).toBe('SCHEDULE_NOT_SET');
  });

  it('is for consultants, and only for their own days', async () => {
    const owner = await openConsultant(ctx, 'owner@example.com');
    const other = await openConsultant(ctx, 'other@example.com');
    const { id } = (await save(owner.agent, []).expect(201)).body.exception;
    await other.agent.delete(`${URL}/${id}`).expect(404);
    expect((await other.agent.get(URL).expect(200)).body.total).toBe(0);
    const customer = await newCustomer();
    await customer.get(URL).expect(403);
    await save(customer, []).expect(403);
  });
});
