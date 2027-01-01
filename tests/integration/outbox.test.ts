import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { book, freeSlots, openConsultant, reschedule, type Agent } from '../booking-helpers.ts';
import { FakeService } from '../fake-service/fake-service.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';
import { fastOutbox, outboxOf, settled, until } from '../outbox-helpers.ts';

const HOUR = 60 * 60_000;
const service = new FakeService();
let env: Record<string, string>;
let ctx: TestContext;
/** How far the app's clock is ahead of the real one. */
let ahead = 0;

beforeAll(async () => {
  env = fastOutbox(await service.listen());
  ctx = await createTestContext(env, { clock: () => Date.now() + ahead });
});
afterEach(async () => {
  service.fault = () => undefined;
  ahead = 0;
  // A message that is still waiting would take the fault that the next test plans for its own.
  await until(async () => {
    const res = await ctx.db.execute(`SELECT 1 FROM outbox WHERE status = 'pending' LIMIT 1`);
    return res.rows.length === 0;
  });
});
afterAll(async () => {
  await ctx.cleanup();
  await service.close();
});

let people = 0;
async function booked({
  customerEmail = `guest-${++people}@example.com`,
  customerZone,
}: { customerEmail?: string; customerZone?: string } = {}) {
  const consultant = await openConsultant(ctx, `host-${++people}@example.com`, 'Asia/Kolkata');
  const { agent: customer, user } = await signedUpAgent(ctx, customerEmail);
  if (customerZone) {
    await customer.patch('/api/v1/auth/me').send({ timezone: customerZone }).expect(200);
  }
  const times = await freeSlots(customer, consultant);
  const res = await book(customer, consultant, times[0]!).expect(201);
  return {
    consultant,
    customer,
    customerId: user.id,
    times,
    id: res.body.booking.id as string,
    requestId: res.headers['x-request-id'] as string,
  };
}

const inbox = async (agent: Agent) => (await agent.get('/api/v1/notifications').expect(200)).body;
const about = (bookingId: string) =>
  service.notifications.filter((n) => n.referenceId === bookingId);
const sendsOf = (bookingId: string) =>
  service.calls.filter((c) => c.path === '/notifications' && c.body.referenceId === bookingId);

describe('messages about a booking', () => {
  it('tells both people and plans a reminder one hour before', async () => {
    const { consultant, customer, customerId, times, id, requestId } = await booked();
    const rows = await settled(ctx.db, id);
    expect(rows.map((r) => r.type)).toEqual([
      'booking.confirmed',
      'booking.confirmed',
      'booking.reminder',
      'booking.reminder',
    ]);
    expect(rows.every((r) => r.correlationId === requestId)).toBe(true);
    expect(sendsOf(id).every((c) => c.correlationId === requestId)).toBe(true);

    const reminders = about(id).filter((n) => n.type === 'booking.reminder');
    expect(reminders.map((n) => n.userRef).sort()).toEqual([consultant.id, customerId].sort());
    const oneHourBefore = new Date(Date.parse(times[0]!) - HOUR).toISOString();
    expect(reminders.every((n) => n.status === 'scheduled' && n.sendAt === oneHourBefore)).toBe(
      true,
    );

    // 09:00 in Kolkata. The customer has not told their own zone yet, so they get the same one.
    const mine = await inbox(customer);
    expect(mine).toMatchObject({ page: 1, limit: 20, total: 1, unread: 1 });
    expect(mine.notifications[0].message).toMatch(
      /^Your session "Career call" with Test User is booked for .+ at 9:00 am \(Asia\/Kolkata time\)\. The meeting link appears on My bookings when Test User adds it\.$/,
    );
    expect(Object.keys(mine.notifications[0]).sort()).toEqual(
      ['bookingId', 'createdAt', 'id', 'message', 'readAt', 'title', 'type', 'waitlistId'].sort(),
    );
    expect(mine.notifications[0].bookingId).toBe(id);
  });

  it('cancels the reminders and says so when a booking is cancelled', async () => {
    const { consultant, customer, id } = await booked();
    await customer.post(`/api/v1/bookings/${id}/cancel`).expect(200);
    await settled(ctx.db, id);
    expect(about(id).filter((n) => n.status === 'scheduled')).toHaveLength(0);
    const [told] = (await inbox(consultant.agent)).notifications;
    expect(told.title).toBe('Booking cancelled');
    expect(told.message).toMatch(/^Test User cancelled your session "Career call" on /);
    expect((await inbox(customer)).notifications[0].message).toMatch(/^You cancelled your session/);
    expect((await inbox(customer)).unread).toBe(2);
  });

  it('replaces the reminders when a booking moves', async () => {
    const { customer, times, id } = await booked();
    await reschedule(customer, id, times[1]!).expect(200);
    const rows = await settled(ctx.db, id);
    expect(rows.slice(4).map((r) => r.type)).toEqual([
      'cancel_reminders',
      'booking.rescheduled',
      'booking.rescheduled',
      'booking.reminder',
      'booking.reminder',
    ]);
    const planned = about(id).filter((n) => n.status === 'scheduled');
    expect(planned.map((n) => n.sendAt)).toEqual([times[0], times[0]]); // 1 hour before times[1]
    expect((await inbox(customer)).notifications[0].message).toMatch(
      /was moved from .+ 9:00 am .+ to .+ 10:00 am/,
    );
  });

  it('tells each person the time in their own zone', async () => {
    const { consultant, customer, times, id } = await booked({ customerZone: 'America/New_York' });
    await reschedule(customer, id, times[1]!).expect(200);
    await settled(ctx.db, id);
    const texts = (userRef: string) =>
      about(id)
        .filter((n) => n.userRef === userRef)
        .map((n) => n.message);
    const forConsultant = texts(consultant.id);
    const forCustomer = about(id)
      .map((n) => n.message)
      .filter((m) => !forConsultant.includes(m));
    expect(forConsultant).toHaveLength(4);
    expect(forCustomer).toHaveLength(4);
    expect(forConsultant.every((m) => m.includes('(Asia/Kolkata time)'))).toBe(true);
    expect(forCustomer.every((m) => m.includes('(America/New_York time)'))).toBe(true);
    expect(forCustomer.join()).not.toMatch(/Kolkata/);

    const { body } = await customer.get('/api/v1/bookings').expect(200);
    expect(body.bookings[0]).toMatchObject({
      consultantTimezone: 'Asia/Kolkata',
      customerTimezone: 'America/New_York',
    });
  });

  it('never greet, because the mail already does', () => {
    const texts = service.notifications.map((n) => n.message);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter((t) => /^(hi|hello|dear|hey)\b/i.test(t))).toEqual([]);
  });

  it('plans no reminder when the session starts within the hour', async () => {
    const consultant = await openConsultant(ctx, 'soon-host@example.com');
    const { agent: customer } = await signedUpAgent(ctx, 'soon-guest@example.com');
    const [first] = await freeSlots(customer, consultant);
    ahead = Date.parse(first!) - HOUR + 60_000 - Date.now();
    const res = await book(customer, consultant, first!).expect(201);
    const rows = await settled(ctx.db, res.body.booking.id);
    expect(rows.map((r) => r.type)).toEqual(['booking.confirmed', 'booking.confirmed']);
  });

  it('tells both people when a suspension cancels the booking', async () => {
    const { consultant, customer, customerId, id } = await booked();
    const { agent: admin } = await loggedInAdmin(ctx, 'suspender@example.com');
    await admin.post(`/api/v1/admin/users/${consultant.id}/suspend`).expect(204);
    const rows = await settled(ctx.db, id);
    expect(rows.slice(4).map((r) => r.type)).toEqual([
      'cancel_reminders',
      'booking.cancelled',
      'booking.cancelled',
    ]);
    const told = about(id).filter((n) => n.type === 'booking.cancelled');
    expect(told.map((n) => n.userRef).sort()).toEqual([consultant.id, customerId].sort());
    expect((await inbox(customer)).notifications[0].message).toMatch(
      /was cancelled by SlotSync\. This consultant is no longer available/,
    );
    // The suspended person gets a text of their own.
    expect(told.find((n) => n.userRef === consultant.id)!.message).toMatch(
      /was cancelled because your SlotSync account was suspended\.$/,
    );
  });

  it('saves no message when the change is refused', async () => {
    const { consultant, customer, times, id } = await booked();
    const { agent: other } = await signedUpAgent(ctx, 'refused-guest@example.com');
    await book(other, consultant, times[1]!).expect(201);
    await settled(ctx.db, id);
    await reschedule(customer, id, times[1]!).expect(409);
    await book(other, consultant, times[0]!).expect(409);
    expect(await outboxOf(ctx.db, id)).toHaveLength(4);
  });
});

describe('old messages', () => {
  it('are deleted 30 days after delivery, and the ones that were given up stay', async () => {
    const { id } = await booked();
    await settled(ctx.db, id);
    const day = 24 * HOUR;
    await ctx.db.execute({
      sql: `UPDATE outbox SET delivered_at = ?, created_at = ? WHERE reference_id = ?`,
      args: [Date.now() - 31 * day, Date.now() - 31 * day, id],
    });
    const oldest = 'SELECT MIN(seq) AS seq FROM outbox WHERE reference_id = ?';
    const { rows } = await ctx.db.execute({ sql: oldest, args: [id] });
    await ctx.db.execute({
      sql: "UPDATE outbox SET status = 'dead', delivered_at = NULL WHERE seq = ?",
      args: [rows[0]!.seq!],
    });
    const recent = await booked();
    await settled(ctx.db, recent.id);

    await ctx.stop();
    ctx = await createTestContext(env, { dir: ctx.dir, clock: () => Date.now() + ahead });
    await until(async () => (await outboxOf(ctx.db, id)).length === 1);
    expect(await outboxOf(ctx.db, id)).toMatchObject([{ status: 'dead' }]);
    expect(await outboxOf(ctx.db, recent.id)).toHaveLength(4);
  });
});

describe('when the service has trouble', () => {
  it('still books, and delivers once it is back', async () => {
    service.fault = () => 'cut';
    const { customer, id } = await booked();
    await until(async () => (await outboxOf(ctx.db, id))[0]!.attempts >= 2);
    expect(about(id)).toHaveLength(0);
    service.fault = () => undefined;
    const rows = await settled(ctx.db, id);
    expect(rows.every((r) => r.status === 'delivered')).toBe(true);
    expect((await inbox(customer)).total).toBe(1);
  });

  it('repeats a message with the same key, so it exists once', async () => {
    // The first answer is lost after the service has saved the message.
    const lost = new Set<string>();
    service.fault = (call) => {
      if (call.path !== '/notifications' || lost.has(call.idempotencyKey!)) return undefined;
      lost.add(call.idempotencyKey!);
      return 'lose-reply';
    };
    const { id } = await booked();
    await settled(ctx.db, id);
    const keys = sendsOf(id).map((c) => c.idempotencyKey);
    expect(keys).toHaveLength(8); // four messages, two attempts each
    expect(new Set(keys).size).toBe(4);
    expect(about(id)).toHaveLength(4);
  });

  it('keeps the order within a booking while an earlier message is failing', async () => {
    let refusals = 3;
    service.fault = (call) => (call.method === 'POST' && refusals-- > 0 ? 429 : undefined);
    const { customer, times, id } = await booked();
    await reschedule(customer, id, times[1]!).expect(200);
    await customer.post(`/api/v1/bookings/${id}/cancel`).expect(200);
    await settled(ctx.db, id);
    const accepted = service.calls
      .filter((c) => c.body.referenceId === id && c.status !== null && c.status < 300)
      .map((c) => c.body.type ?? 'cancel');
    expect(accepted).toEqual([
      ...['booking.confirmed', 'booking.confirmed', 'booking.reminder', 'booking.reminder'],
      ...['cancel', 'booking.rescheduled', 'booking.rescheduled'],
      ...['booking.reminder', 'booking.reminder'],
      ...['cancel', 'booking.cancelled', 'booking.cancelled'],
    ]);
    expect(about(id).filter((n) => n.status === 'scheduled')).toHaveLength(0);
  });

  it.each([401, 403])(
    'keeps messages when our key is refused (%i) until it is fixed',
    async (status) => {
      service.fault = () => status;
      const { id } = await booked();
      await until(async () => (await outboxOf(ctx.db, id))[0]!.attempts >= 2);
      service.fault = () => undefined;
      const rows = await settled(ctx.db, id);
      expect(rows.every((r) => r.status === 'delivered')).toBe(true);
    },
  );

  it('gives up on a message that is refused and goes on with the next', async () => {
    let refused = false;
    service.fault = (call) => {
      if (refused || call.path !== '/notifications') return undefined;
      refused = true;
      return 400;
    };
    const { id } = await booked();
    const rows = await settled(ctx.db, id);
    expect(rows.map((r) => r.status)).toEqual(['dead', 'delivered', 'delivered', 'delivered']);
    expect(rows[0]).toMatchObject({ attempts: 1, lastError: '400 INJECTED' });
  });

  it('drops a reminder that would arrive after the session has started', async () => {
    service.fault = () => 503;
    const { times, id } = await booked();
    ahead = Date.parse(times[0]!) + 1 - Date.now();
    service.fault = () => undefined;
    const rows = await settled(ctx.db, id);
    expect(rows.map((r) => r.status)).toEqual(['delivered', 'delivered', 'dead', 'dead']);
    expect(rows[2]!.lastError).toBe('expired');
  });

  it('delivers what was still waiting after a restart', async () => {
    service.fault = () => 503;
    const { id } = await booked();
    await until(async () => (await outboxOf(ctx.db, id))[0]!.attempts >= 1);
    await ctx.stop();
    service.fault = () => undefined;
    ctx = await createTestContext(env, { dir: ctx.dir, clock: () => Date.now() + ahead });
    const rows = await settled(ctx.db, id);
    expect(rows.every((r) => r.status === 'delivered')).toBe(true);
  });
});
