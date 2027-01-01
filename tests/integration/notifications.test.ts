import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { book, freeSlots, openConsultant, type Agent } from '../booking-helpers.ts';
import { FakeService } from '../fake-service/fake-service.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';
import { fastOutbox, settled } from '../outbox-helpers.ts';

const service = new FakeService();
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext(fastOutbox(await service.listen()));
});
afterEach(() => {
  service.fault = () => undefined;
});
afterAll(async () => {
  await ctx.cleanup();
  await service.close();
});

const list = async (agent: Agent, query = '') =>
  (await agent.get(`/api/v1/notifications${query}`).expect(200)).body;

/** A customer with two bookings, so with two unread notifications. */
async function customerWithTwo(name: string, customerEmail = `${name}-guest@example.com`) {
  const consultant = await openConsultant(ctx, `${name}-host@example.com`);
  const { agent: customer } = await signedUpAgent(ctx, customerEmail);
  const times = await freeSlots(customer, consultant);
  for (const startAt of times.slice(0, 2)) {
    const res = await book(customer, consultant, startAt).expect(201);
    await settled(ctx.db, res.body.booking.id);
  }
  return { consultant, customer };
}

const UNAVAILABLE = {
  code: 'NOTIFICATIONS_UNAVAILABLE',
  message: 'Notifications are not available right now. Your bookings are not affected.',
};

describe('my notifications', () => {
  it('come in pages with an unread count that reading lowers', async () => {
    const { customer } = await customerWithTwo('reader');
    const first = await list(customer, '?page=1&limit=1');
    expect(first).toMatchObject({ page: 1, limit: 1, total: 2, unread: 2 });
    expect(first.notifications).toHaveLength(1);

    const url = `/api/v1/notifications/${first.notifications[0].id}/read`;
    const read = await customer.post(url).expect(200);
    expect(read.body.notification.readAt).not.toBeNull();
    await customer.post(url).expect(200); // safe to repeat
    expect((await list(customer)).unread).toBe(1);

    expect((await customer.post('/api/v1/notifications/read-all').expect(200)).body).toEqual({
      updated: 1,
    });
    expect((await list(customer)).unread).toBe(0);
    await customer.get('/api/v1/notifications?limit=51').expect(400);
  });

  it('are invisible to other people', async () => {
    const { customer } = await customerWithTwo('private');
    const { agent: stranger } = await signedUpAgent(ctx, 'nosy@example.com');
    const { notifications } = await list(customer);
    expect((await list(stranger)).total).toBe(0);
    const res = await stranger.post(`/api/v1/notifications/${notifications[0].id}/read`);
    expect(res.status).toBe(404);
    await stranger.post('/api/v1/notifications/read-all').expect(200);
    expect((await list(customer)).unread).toBe(2);
    await request(ctx.app).get('/api/v1/notifications').expect(401);
    await stranger.post('/api/v1/notifications/not-an-id/read').expect(400);
  });

  it('never contain an email address or the name of the service behind them', async () => {
    const { customer } = await customerWithTwo('clean');
    const text = JSON.stringify(await list(customer));
    expect(text).not.toMatch(/@example\.com|notiflow/i);
  });
});

describe('failed notifications (admin)', () => {
  it('can be listed and tried again once', async () => {
    const { customer } = await customerWithTwo('failing', 'bounce-guest@example.com');
    const { agent: admin } = await loggedInAdmin(ctx, 'failed-admin@example.com');
    const failed = (await admin.get('/api/v1/admin/notifications/failed?limit=1').expect(200)).body;
    expect(failed).toMatchObject({ page: 1, limit: 1, total: 2 });
    expect(failed.notifications[0]).toMatchObject({
      status: 'failed',
      attempts: 5,
      lastError: 'mailbox unavailable',
    });

    const url = `/api/v1/admin/notifications/${failed.notifications[0].id}/retry`;
    await customer.post(url).expect(403);
    await customer.get('/api/v1/admin/notifications/failed').expect(403);
    expect((await admin.post(url).expect(202)).body.notification.status).toBe('queued');
    expect((await admin.post(url).expect(409)).body.error.code).toBe('NOT_FAILED');
    const unknown = '00000000-0000-4000-8000-000000000000';
    await admin.post(`/api/v1/admin/notifications/${unknown}/retry`).expect(404);

    // Only the retry that was accepted is in the audit log.
    const { body: log } = await admin.get('/api/v1/admin/audit-log?action=email.retried');
    expect(log.total).toBe(1);
    expect(log.entries[0]).toMatchObject({ targetId: failed.notifications[0].id, user: null });
  });
});

describe('reminder emails', () => {
  const url = '/api/v1/notifications/preferences';

  it('can be switched off by each person for themselves', async () => {
    const { customer, consultant } = await customerWithTwo('quiet');
    expect((await customer.get(url).expect(200)).body).toEqual({ reminderEmails: true });
    const saved = await customer.put(url).send({ reminderEmails: false }).expect(200);
    expect(saved.body).toEqual({ reminderEmails: false });
    expect((await customer.get(url)).body).toEqual({ reminderEmails: false });
    expect((await consultant.agent.get(url)).body).toEqual({ reminderEmails: true });

    // The reminders are not mailed, and the inbox still shows them.
    service.runReminders();
    const inbox = await list(customer);
    expect(inbox.total).toBe(4);
    expect(inbox.notifications[0]).toMatchObject({ waitlistId: null });
  });

  it('need a yes or a no, a login and a working service', async () => {
    const { agent } = await signedUpAgent(ctx, 'undecided@example.com');
    for (const body of [{}, { reminderEmails: 'no' }, { reminderEmails: false, sms: true }]) {
      await agent.put(url).send(body).expect(400);
    }
    await request(ctx.app).get(url).expect(401);
    service.fault = () => 500;
    expect((await agent.get(url).expect(503)).body.error).toMatchObject(UNAVAILABLE);
    await agent.put(url).send({ reminderEmails: false }).expect(503);
  });
});

describe('delivery statistics (admin)', () => {
  const url = '/api/v1/admin/notifications/stats';

  it('are about a period, by default the last 30 days', async () => {
    await customerWithTwo('counted');
    const { agent: admin } = await loggedInAdmin(ctx, 'stats-admin@example.com');
    const { body } = await admin.get(url).expect(200);
    expect(Date.parse(body.to) - Date.parse(body.from)).toBe(30 * 86_400_000);
    expect(body.sent).toBeGreaterThan(0);
    expect(body).toMatchObject({ waiting: 0, oldestWaitingSeconds: null });

    // Another offset is fine for us; the service behind it gets UTC.
    const from = encodeURIComponent('2027-01-01T05:30:00+05:30');
    const day = await admin.get(`${url}?from=${from}&to=2027-01-02T00:00:00Z`).expect(200);
    expect(day.body.from).toBe('2027-01-01T00:00:00.000Z');
    await admin.get(`${url}?from=2027-01-02T00:00:00Z&to=2027-01-02T00:00:00Z`).expect(400);
    await admin.get(`${url}?from=yesterday`).expect(400);
  });

  it('are not for other people', async () => {
    const { agent } = await signedUpAgent(ctx, 'curious@example.com');
    await agent.get(url).expect(403);
  });
});

describe('when the service does not answer properly', () => {
  it('says so in our own words, whatever went wrong', async () => {
    const { agent } = await signedUpAgent(ctx, 'outage@example.com');
    for (const fault of ['cut', 400, 401, 404, 409, 429, 500, 503] as const) {
      service.fault = () => fault;
      const res = await agent.get('/api/v1/notifications').expect(503);
      expect(res.body.error).toMatchObject(UNAVAILABLE);
      expect(JSON.stringify(res.body)).not.toMatch(/notiflow|INJECTED/i);
    }
  });

  it('answers within about three seconds when the service hangs', async () => {
    const { agent } = await signedUpAgent(ctx, 'hanging@example.com');
    service.fault = () => 'hang';
    const started = Date.now();
    await agent.get('/api/v1/notifications').expect(503);
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it('works without the feature: bookings yes, messages no', async () => {
    const off = await createTestContext();
    const consultant = await openConsultant(off, 'off-host@example.com');
    const { agent: customer } = await signedUpAgent(off, 'off-guest@example.com');
    const [first] = await freeSlots(customer, consultant);
    await book(customer, consultant, first!).expect(201);
    expect((await off.db.execute('SELECT * FROM outbox')).rows).toHaveLength(0);
    const res = await customer.get('/api/v1/notifications').expect(503);
    expect(res.body.error).toMatchObject(UNAVAILABLE);
    await off.cleanup();
  });
});

describe('many bookings at once', () => {
  it('get a clear answer each and lose no message', async () => {
    const consultant = await openConsultant(ctx, 'busy-host@example.com');
    const guests = await Promise.all(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => signedUpAgent(ctx, `crowd-${n}@example.com`)),
    );
    const times = await freeSlots(guests[0]!.agent, consultant);
    const results = await Promise.all(
      guests.map(({ agent }, i) => book(agent, consultant, times[i % 4]!)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([
      ...[201, 201, 201, 201],
      ...[409, 409, 409, 409],
    ]);
    for (const res of results.filter((r) => r.status === 201)) {
      expect(await settled(ctx.db, res.body.booking.id)).toHaveLength(4);
    }
  });
});
