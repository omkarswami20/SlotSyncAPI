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

type Agent = Awaited<ReturnType<typeof signedUpAgent>>['agent'];

const now = new Date();
const today = { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate() };
const DATE = formatLocalDate(addDays(today, 2));

/** A consultant open 09:00-12:00 UTC every day with one 60 minute service. */
async function openConsultant(email: string) {
  const c = await approvedConsultant(ctx, email);
  const rules = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '09:00', end: '12:00' }));
  await c.agent.put('/api/v1/availability/mine').send({ timezone: 'UTC', rules }).expect(200);
  const res = await c.agent
    .post('/api/v1/services')
    .send({ name: 'Call', durationMinutes: 60 })
    .expect(201);
  return { ...c, serviceId: res.body.service.id as string };
}
type Consultant = Awaited<ReturnType<typeof openConsultant>>;

const slotsUrl = (c: Consultant, date = DATE) =>
  `/api/v1/bookings/slots?consultantId=${c.id}&serviceId=${c.serviceId}&from=${date}&to=${date}`;
const slots = async (agent: Agent, c: Consultant, date = DATE) =>
  (await agent.get(slotsUrl(c, date)).expect(200)).body.slots.map(
    (s: { startAt: string }) => s.startAt,
  ) as string[];
const book = (agent: Agent, c: Consultant, startAt: string) =>
  agent.post('/api/v1/bookings').send({ serviceId: c.serviceId, startAt });

describe('nobody is in two sessions at once, whatever their role', () => {
  it('a consultant with a session cannot book another consultant at that time', async () => {
    const priya = await openConsultant('priya@example.com');
    const karan = await openConsultant('karan@example.com');
    const { agent: customer } = await signedUpAgent(ctx, 'cust-a@example.com');
    const [first, second] = await slots(customer, priya);
    await book(customer, priya, first!).expect(201);

    const res = await book(priya.agent, karan, first!).expect(409);
    expect(res.body.error.code).toBe('CUSTOMER_BUSY');
    await book(priya.agent, karan, second!).expect(201);
  });

  it('a consultant who booked a session cannot be booked at that time', async () => {
    const priya = await openConsultant('priya2@example.com');
    const karan = await openConsultant('karan2@example.com');
    const { agent: customer } = await signedUpAgent(ctx, 'cust-b@example.com');
    const [first] = await slots(customer, karan);
    await book(priya.agent, karan, first!).expect(201);

    expect(await slots(customer, priya)).not.toContain(first);
    const res = await book(customer, priya, first!).expect(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');
  });

  it('holds when both bookings arrive together', async () => {
    const priya = await openConsultant('priya3@example.com');
    const karan = await openConsultant('karan3@example.com');
    const { agent: customer } = await signedUpAgent(ctx, 'cust-c@example.com');
    const [first] = await slots(customer, priya);
    const results = await Promise.all([
      book(customer, priya, first!),
      book(priya.agent, karan, first!),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('does not offer a customer the times when they are busy', async () => {
    const one = await openConsultant('one@example.com');
    const two = await openConsultant('two@example.com');
    const { agent: customer } = await signedUpAgent(ctx, 'cust-d@example.com');
    const [first] = await slots(customer, one);
    await book(customer, one, first!).expect(201);
    expect(await slots(customer, two)).toHaveLength(2);
    const { agent: other } = await signedUpAgent(ctx, 'cust-e@example.com');
    expect(await slots(other, two)).toHaveLength(3);
  });
});

describe('suspending a consultant', () => {
  it('cancels future sessions they give, tells the customer why, and closes the calendar', async () => {
    const c = await openConsultant('gone@example.com');
    const other = await openConsultant('stays@example.com');
    const { agent: customer, user } = await signedUpAgent(ctx, 'left-behind@example.com');
    const [first, second] = await slots(customer, c);
    await book(customer, c, first!).expect(201);
    await book(customer, other, second!).expect(201);
    // A session in the past must stay as it was.
    await ctx.db.execute({
      sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at, status, created_at)
            VALUES ('past', ?, ?, ?, 1000, 2000, 'confirmed', 0)`,
      args: [c.id, user.id, c.serviceId],
    });

    const { agent: admin } = await loggedInAdmin(ctx, 'suspender@example.com');
    await admin.post(`/api/v1/admin/users/${c.id}/suspend`).expect(204);

    const { bookings } = (await customer.get('/api/v1/bookings').expect(200)).body;
    const byConsultant = (id: string) =>
      bookings.filter((b: { consultant: { id: string } }) => b.consultant.id === id);
    expect(byConsultant(c.id)).toMatchObject([
      { status: 'confirmed', cancelReason: null },
      {
        status: 'cancelled',
        cancelledBy: 'platform',
        cancelReason: expect.stringMatching(/no longer available/),
      },
    ]);
    expect(byConsultant(other.id)).toMatchObject([{ status: 'confirmed' }]);

    await customer.get(slotsUrl(c)).expect(404);
    await book(customer, c, second!).expect(404);
    await c.agent.get('/api/v1/auth/me').expect(401);
  });

  it('refuses a late booking in the database too', async () => {
    const c = await openConsultant('late@example.com');
    const { user } = await signedUpAgent(ctx, 'late-customer@example.com');
    await ctx.db.execute({
      sql: "UPDATE users SET status = 'suspended' WHERE id = ?",
      args: [c.id],
    });
    await expect(
      ctx.db.execute({
        sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at, status, created_at)
              VALUES ('late', ?, ?, ?, 1000, 2000, 'confirmed', 0)`,
        args: [c.id, user.id, c.serviceId],
      }),
    ).rejects.toThrow(/CONSULTANT_INACTIVE/);
  });
});

describe('suspending a customer', () => {
  it('cancels the sessions they booked and tells the consultant why', async () => {
    const c = await openConsultant('kept@example.com');
    const { agent: customer, user } = await signedUpAgent(ctx, 'leaves@example.com');
    const { agent: other } = await signedUpAgent(ctx, 'remains@example.com');
    const [first, second] = await slots(customer, c);
    await book(customer, c, first!).expect(201);
    await book(other, c, second!).expect(201);

    const { agent: admin } = await loggedInAdmin(ctx, 'customer-suspender@example.com');
    await admin.post(`/api/v1/admin/users/${user.id}/suspend`).expect(204);

    const { bookings } = (await c.agent.get('/api/v1/bookings').expect(200)).body;
    expect(bookings).toMatchObject([
      {
        status: 'cancelled',
        cancelledBy: 'platform',
        cancelReason: 'This customer is no longer on SlotSync.',
      },
      { status: 'confirmed' },
    ]);
    expect(await slots(other, c)).toContain(first); // free again
  });

  it('refuses a booking that arrives a moment later in the database too', async () => {
    const c = await openConsultant('late-host@example.com');
    const { user } = await signedUpAgent(ctx, 'too-late@example.com');
    await ctx.db.execute({
      sql: "UPDATE users SET status = 'suspended' WHERE id = ?",
      args: [user.id],
    });
    await expect(
      ctx.db.execute({
        sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at, status, created_at)
              VALUES ('late-customer', ?, ?, ?, 1000, 2000, 'confirmed', 0)`,
        args: [c.id, user.id, c.serviceId],
      }),
    ).rejects.toThrow(/CUSTOMER_INACTIVE/);
  });
});

describe('booking limit', () => {
  it('opens the calendar for 90 days', async () => {
    const c = await openConsultant('limit@example.com');
    const { agent } = await signedUpAgent(ctx, 'limit-customer@example.com');
    const inside = formatLocalDate(addDays(today, 88));
    const outside = formatLocalDate(addDays(today, 92));
    expect(await slots(agent, c, inside)).toHaveLength(3);
    expect(await slots(agent, c, outside)).toHaveLength(0);
    const res = await book(agent, c, `${outside}T09:00:00.000Z`).expect(422);
    expect(res.body.error.code).toBe('TOO_FAR_AHEAD');
  });
});

describe('my bookings in pages', () => {
  it('splits upcoming and history and counts all of them', async () => {
    const c = await openConsultant('pages@example.com');
    const { agent, user } = await signedUpAgent(ctx, 'pages-customer@example.com');
    const free = await slots(agent, c);
    const booked = [];
    for (const s of free) booked.push((await book(agent, c, s).expect(201)).body.booking.id);
    await agent.post(`/api/v1/bookings/${booked[1]}/cancel`).expect(200);
    await ctx.db.execute({
      sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at, status, created_at)
            VALUES ('old', ?, ?, ?, 1000, 2000, 'confirmed', 0)`,
      args: [c.id, user.id, c.serviceId],
    });
    const list = async (query: string) => {
      const { body } = await agent.get(`/api/v1/bookings?${query}`).expect(200);
      return { ids: body.bookings.map((b: { id: string }) => b.id), total: body.total };
    };
    expect(await list('view=upcoming')).toEqual({ ids: [booked[0], booked[2]], total: 2 });
    expect(await list('view=history')).toEqual({ ids: [booked[1], 'old'], total: 2 });
    expect(await list('view=upcoming&limit=1&page=2')).toEqual({ ids: [booked[2]], total: 2 });
    expect((await list('')).total).toBe(4);
    await agent.get('/api/v1/bookings?limit=101').expect(400);
    await agent.get('/api/v1/bookings?view=all').expect(400);

    const cancelled = (await agent.get('/api/v1/bookings?view=history')).body.bookings[0];
    expect(cancelled).toMatchObject({ cancelledBy: 'customer', cancelReason: null });
  });
});

describe('catalog', () => {
  it('shows the approved headline and bio, never the email', async () => {
    const c = await openConsultant('shown@example.com');
    const { agent } = await signedUpAgent(ctx, 'viewer@example.com');
    const res = await agent.get('/api/v1/services/catalog').expect(200);
    const entry = res.body.consultants.find((x: { id: string }) => x.id === c.id);
    expect(entry).toMatchObject({ headline: 'Senior career coach' });
    expect(entry.bio).toMatch(/Ten years/);
    expect(JSON.stringify(res.body)).not.toMatch(/shown@example\.com/);
  });
});
