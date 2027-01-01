import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../../src/db/client.ts';
import {
  book,
  freeSlots,
  openConsultant,
  reschedule,
  SLOT_DAY,
  type Agent,
  type Consultant,
} from '../booking-helpers.ts';
import { FakeService } from '../fake-service/fake-service.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';
import { login, openStream } from '../live-helpers.ts';
import { fastOutbox, until } from '../outbox-helpers.ts';

const MINUTE = 60_000;
const service = new FakeService();
let ctx: TestContext;
/** An app whose job runs only when something changes, so nothing tidies up in the background. */
let quiet: TestContext;

beforeAll(async () => {
  ctx = await createTestContext({ ...fastOutbox(await service.listen()), WAITLIST_POLL_MS: '50' });
  quiet = await createTestContext({ WAITLIST_POLL_MS: '3600000' });
});
afterAll(async () => {
  await ctx.cleanup();
  await quiet.cleanup();
  await service.close();
});

let people = 0;
const person = (c: TestContext, name = 'guest') =>
  signedUpAgent(c, `${name}-${++people}@example.com`);

/** A consultant whose day is full, and who booked what. */
async function fullDay(c = ctx) {
  const host = await openConsultant(c, `host-${++people}@example.com`);
  const { agent: owner } = await person(c, 'owner');
  const times = await freeSlots(owner, host);
  const bookings: string[] = [];
  for (const t of times) bookings.push((await book(owner, host, t).expect(201)).body.booking.id);
  return { host, owner, times, bookings };
}
const cancel = (agent: Agent, id: string) =>
  agent.post(`/api/v1/bookings/${id}/cancel`).expect(200);
const join = (agent: Agent, host: Consultant, date = SLOT_DAY) =>
  agent.post('/api/v1/waitlist').send({ serviceId: host.serviceId, date });
const entries = async (agent: Agent) =>
  (await agent.get('/api/v1/waitlist').expect(200)).body.entries as {
    id: string;
    status: string;
    position: number | null;
    offer: { startAt: string; endAt: string; expiresAt: string } | null;
  }[];
/** Somebody in the line of this consultant. */
async function waiter(host: Consultant, c = ctx) {
  const { agent, user } = await person(c, 'waiter');
  const res = await join(agent, host).expect(201);
  return { agent, id: res.body.entry.id as string, userId: user.id };
}
const offerOf = (agent: Agent) =>
  until(async () => (await entries(agent)).find((e) => e.status === 'offered')?.offer);
/** As if the 15 minutes were over. */
const runOut = (c: TestContext, id: string) =>
  c.db.execute({
    sql: 'UPDATE waitlist_entries SET offer_expires_at = ? WHERE id = ?',
    args: [Date.now() - 1, id],
  });

describe('the days that can be booked', () => {
  it('are named with the free times, so that a full day differs from a day off', async () => {
    const { host } = await fullDay();
    const { agent } = await person(ctx);
    const url = `/api/v1/bookings/slots?consultantId=${host.id}&serviceId=${host.serviceId}&from=${SLOT_DAY}&to=${SLOT_DAY}`;
    const full = await agent.get(url).expect(200);
    expect(full.body).toMatchObject({ slots: [], bookableDates: [SLOT_DAY] });
    const none = { timezone: 'UTC', rules: [] };
    await host.agent.put('/api/v1/availability/mine').send(none).expect(200);
    const off = await agent.get(url).expect(200);
    expect(off.body).toMatchObject({ slots: [], bookableDates: [] });
  });
});

describe('joining the waitlist', () => {
  it('is for a full working day, once, and not for yourself', async () => {
    const host = await openConsultant(ctx, 'rules-host@example.com');
    const { agent } = await person(ctx);
    const code = async (date: string, status: number) =>
      (await join(agent, host, date).expect(status)).body.error.code;
    expect(await code(SLOT_DAY, 409)).toBe('SLOTS_AVAILABLE');
    expect(await code('2020-01-01', 422)).toBe('DAY_NOT_BOOKABLE');
    await join(agent, host, '2027-02-30').expect(400);
    await agent
      .post('/api/v1/waitlist')
      .send({ serviceId: randomUUID(), date: SLOT_DAY })
      .expect(404);

    const full = await fullDay();
    const res = await join(agent, full.host).expect(201);
    expect(res.body.entry).toMatchObject({
      consultant: { id: full.host.id, fullName: 'Test User' },
      service: { name: 'Career call', durationMinutes: 60, priceInr: 500 },
      date: SLOT_DAY,
      timezone: 'UTC',
      status: 'waiting',
      position: 1,
      offer: null,
    });
    expect((await join(agent, full.host).expect(409)).body.error.code).toBe('ALREADY_WAITING');
    const own = await join(full.host.agent, full.host).expect(409);
    expect(own.body.error.code).toBe('CANNOT_BOOK_SELF');
  });

  it('shows the place in the line and nothing about the others', async () => {
    const { host } = await fullDay();
    const first = await waiter(host);
    const second = await waiter(host);
    expect(await entries(first.agent)).toMatchObject([{ position: 1 }]);
    expect(await entries(second.agent)).toMatchObject([{ position: 2 }]);
    expect(JSON.stringify(await entries(second.agent))).not.toContain(first.userId);
    await first.agent.delete(`/api/v1/waitlist/${second.id}`).expect(404);
    await first.agent.delete(`/api/v1/waitlist/${first.id}`).expect(204);
    await first.agent.delete(`/api/v1/waitlist/${first.id}`).expect(404);
    expect(await entries(first.agent)).toEqual([]);
    expect(await entries(second.agent)).toMatchObject([{ position: 1 }]);
  });

  it('is possible for ten days at most', async () => {
    const days = [await fullDay(), await fullDay(), await fullDay()];
    const { host } = days[0]!;
    const { agent, user } = await person(ctx);
    for (let day = 1; day <= 9; day++) {
      await ctx.db.execute({
        sql: `INSERT INTO waitlist_entries (id, customer_id, consultant_id, service_id, date,
                                            timezone, from_at, to_at, created_at)
              VALUES (?, ?, ?, ?, ?, 'UTC', ?, ?, 0)`,
        args: [
          randomUUID(),
          user.id,
          host.id,
          host.serviceId,
          `2999-01-${String(day).padStart(2, '0')}`,
          32472144000000 + day,
          32472144000001 + day,
        ],
      });
    }
    // Three at the same moment, and room for one.
    const results = await Promise.all(days.map((d) => join(agent, d.host)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const refused = results.filter((r) => r.status === 409).map((r) => r.body.error.code);
    expect(refused).toEqual(['TOO_MANY_WAITLISTS', 'TOO_MANY_WAITLISTS']);
  });
});

describe('a time that becomes free', () => {
  it('is held for the first in line, who books it like any other time', async () => {
    const { host, owner, times, bookings } = await fullDay();
    const first = await waiter(host);
    const second = await waiter(host);
    await first.agent.patch('/api/v1/auth/me').send({ timezone: 'Asia/Kolkata' }).expect(200);
    const { agent: stranger } = await person(ctx, 'stranger');

    await cancel(owner, bookings[1]!);
    const offer = await offerOf(first.agent);
    expect(offer.startAt).toBe(times[1]);
    const left = Date.parse(offer.expiresAt) - Date.now();
    expect(left).toBeGreaterThan(14 * MINUTE);
    expect(left).toBeLessThanOrEqual(15 * MINUTE);

    // Everybody else: not in the list, not bookable, not reachable by moving a session.
    expect(await freeSlots(stranger, host)).toEqual([]);
    expect(await freeSlots(first.agent, host)).toEqual([times[1]]);
    expect((await book(stranger, host, times[1]!).expect(409)).body.error.code).toBe('SLOT_TAKEN');
    await reschedule(owner, bookings[0]!, times[1]!).expect(409);
    expect(await entries(second.agent)).toMatchObject([{ status: 'waiting', position: 1 }]);

    // The message, in the zone of the reader.
    const told = await until(async () =>
      service.notifications.find((n) => n.referenceId === first.id),
    );
    expect(told).toMatchObject({ type: 'waitlist.offer', userRef: first.userId });
    expect(told.message).toMatch(
      /^"Career call" with Test User is free on .+\(Asia\/Kolkata time\)/,
    );
    const inbox = (await first.agent.get('/api/v1/notifications').expect(200)).body;
    expect(inbox.notifications[0]).toMatchObject({ bookingId: null, waitlistId: first.id });

    await book(first.agent, host, times[1]!).expect(201);
    expect(await entries(first.agent)).toEqual([]);
    const row = await ctx.db.execute({
      sql: 'SELECT status FROM waitlist_entries WHERE id = ?',
      args: [first.id],
    });
    expect(row.rows[0]!.status).toBe('booked');
    expect(await entries(second.agent)).toMatchObject([{ status: 'waiting' }]);
  });

  it('goes to the next when it is refused or runs out, and nobody is asked twice', async () => {
    const { host, owner, times, bookings } = await fullDay();
    const [a, b, c] = [await waiter(host), await waiter(host), await waiter(host)];
    await cancel(owner, bookings[0]!);
    await offerOf(a.agent);
    await a.agent.delete(`/api/v1/waitlist/${a.id}`).expect(204);
    expect((await offerOf(b.agent)).startAt).toBe(times[0]);
    await runOut(ctx, b.id);
    expect((await offerOf(c.agent)).startAt).toBe(times[0]);
    expect(await entries(b.agent)).toMatchObject([{ status: 'expired', offer: null }]);
    await runOut(ctx, c.id);

    const { agent: stranger } = await person(ctx, 'stranger');
    await until(async () => (await freeSlots(stranger, host)).length === 1);
    expect(await entries(a.agent)).toEqual([]);
    expect(await entries(b.agent)).toMatchObject([{ status: 'expired' }]);
  });

  it('is offered also when a session moves away or the consultant adds hours', async () => {
    const { host, owner, times, bookings } = await fullDay();
    const moved = await waiter(host);
    const added = await waiter(host);
    const nextDay = new Date(Date.parse(times[0]!) + 24 * 60 * MINUTE).toISOString();
    await reschedule(owner, bookings[0]!, nextDay).expect(200);
    expect((await offerOf(moved.agent)).startAt).toBe(times[0]);

    const hours = [{ start: '09:00', end: '14:00' }];
    await host.agent
      .post('/api/v1/availability/exceptions')
      .send({ date: SLOT_DAY, hours })
      .expect(201);
    expect((await offerOf(added.agent)).startAt).toBe(`${SLOT_DAY}T13:00:00.000Z`);
  });

  it('is offered when it became free while the server was down', async () => {
    let c = await createTestContext();
    const { host, bookings } = await fullDay(c);
    const { id } = await waiter(host, c);
    await c.stop();
    c = await createTestContext({}, { dir: c.dir });
    const before = await c.db.execute("SELECT 1 FROM waitlist_entries WHERE status = 'offered'");
    expect(before.rows).toHaveLength(0);
    await c.stop();

    const db = createDb({ TURSO_DATABASE_URL: `file:${c.dir.replaceAll('\\', '/')}/test.db` });
    await db.execute({
      sql: "UPDATE bookings SET status = 'cancelled' WHERE id = ?",
      args: [bookings[2]!],
    });
    db.close();
    c = await createTestContext({}, { dir: c.dir });
    await until(async () => {
      const res = await c.db.execute({
        sql: "SELECT 1 FROM waitlist_entries WHERE id = ? AND status = 'offered'",
        args: [id],
      });
      return res.rows.length === 1;
    });
    await c.cleanup();
  });

  it('skips somebody who is busy then, until they are not', async () => {
    const { host, owner, times, bookings } = await fullDay();
    const other = await openConsultant(ctx, `other-${++people}@example.com`);
    const busy = await waiter(host);
    const next = await waiter(host);
    const elsewhere = await book(busy.agent, other, times[0]!).expect(201);
    await cancel(owner, bookings[0]!);
    expect((await offerOf(next.agent)).startAt).toBe(times[0]);
    expect(await entries(busy.agent)).toMatchObject([{ status: 'waiting', position: 1 }]);

    await next.agent.delete(`/api/v1/waitlist/${next.id}`).expect(204);
    await cancel(busy.agent, elsewhere.body.booking.id);
    expect((await offerOf(busy.agent)).startAt).toBe(times[0]);
  });

  it('tells the open page of the person at once', async () => {
    const { host, owner, bookings } = await fullDay();
    const url = await ctx.listen();
    const { user } = await person(ctx, 'live-waiter');
    const cookie = await login(url, `live-waiter-${people}@example.com`);
    expect(user.id).toBeTruthy();
    const joined = await fetch(`${url}/api/v1/waitlist`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ serviceId: host.serviceId, date: SLOT_DAY }),
    });
    expect(joined.status).toBe(201);
    const stream = await openStream(url, cookie);
    await stream.next('ready');
    await cancel(owner, bookings[0]!);
    expect((await stream.next('waitlist')).data).toEqual({});
    stream.close();
  });
});

describe('the hold is a rule of the database', () => {
  const insert = (host: Consultant, customerId: string, startAt: number, minutes = 60) =>
    ctx.db.execute({
      sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at,
                                  status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'confirmed', 0)`,
      args: [
        randomUUID(),
        host.id,
        customerId,
        host.serviceId,
        startAt,
        startAt + minutes * MINUTE,
      ],
    });

  it('against SQL that goes around the service, with the buffer', async () => {
    const { host, owner, times, bookings } = await fullDay();
    const { agent, id } = await waiter(host);
    const { user: stranger } = await person(ctx, 'stranger');
    await cancel(owner, bookings[0]!);
    await offerOf(agent);
    const at = Date.parse(times[0]!);
    await expect(insert(host, stranger.id, at + 30 * MINUTE, 15)).rejects.toThrow(/SLOT_TAKEN/);
    await expect(
      ctx.db.execute({
        sql: 'UPDATE bookings SET start_at = ?, end_at = ? WHERE id = ?',
        args: [at - 30 * MINUTE, at + 30 * MINUTE, bookings[2]!],
      }),
    ).rejects.toThrow(/SLOT_TAKEN/);

    // 08:15-08:45 does not touch the held 09:00, until the consultant wants 30 minutes in between.
    await ctx.db.execute({
      sql: 'UPDATE consultant_profiles SET buffer_minutes = 30 WHERE user_id = ?',
      args: [host.id],
    });
    await expect(insert(host, stranger.id, at - 45 * MINUTE, 30)).rejects.toThrow(/SLOT_TAKEN/);
    await ctx.db.execute({
      sql: 'UPDATE consultant_profiles SET buffer_minutes = 0 WHERE user_id = ?',
      args: [host.id],
    });
    await insert(host, stranger.id, at - 45 * MINUTE, 30);

    // The consultant cannot fill it by attending something else either.
    const other = await openConsultant(ctx, `elsewhere-${++people}@example.com`);
    await expect(insert(other, host.id, at)).rejects.toThrow(/SLOT_TAKEN/);

    // A taken time cannot be offered, and a finished entry cannot come back.
    const second = await waiter(host).catch(() => null);
    expect(second).not.toBeNull();
    await expect(
      ctx.db.execute({
        sql: `UPDATE waitlist_entries SET status = 'offered', offer_start_at = ?, offer_end_at = ?,
                                          offer_expires_at = ? WHERE id = ?`,
        args: [at, at + 60 * MINUTE, Date.now() + MINUTE, second!.id],
      }),
    ).rejects.toThrow(/SLOT_TAKEN/);
    await agent.delete(`/api/v1/waitlist/${id}`).expect(204);
    await expect(
      ctx.db.execute({
        sql: "UPDATE waitlist_entries SET status = 'waiting' WHERE id = ?",
        args: [id],
      }),
    ).rejects.toThrow(/WAITLIST_STATUS/);
  });

  it('and ends at its moment, although no job runs', async () => {
    const { host, owner, times, bookings } = await fullDay(quiet);
    const { agent, id } = await waiter(host, quiet);
    const { agent: stranger } = await person(quiet, 'stranger');
    await cancel(owner, bookings[0]!);
    await offerOf(agent);
    await book(stranger, host, times[0]!).expect(409);
    await runOut(quiet, id);
    const row = await quiet.db.execute({
      sql: 'SELECT status FROM waitlist_entries WHERE id = ?',
      args: [id],
    });
    expect(row.rows[0]!.status).toBe('offered'); // nobody has tidied up
    expect(await entries(agent)).toMatchObject([{ status: 'expired', offer: null }]);
    expect(await freeSlots(stranger, host)).toEqual([times[0]]);
    await book(stranger, host, times[0]!).expect(201);
  });
});

describe('races', () => {
  it('the holder wins against strangers who book in the same moment', async () => {
    const { host, owner, times, bookings } = await fullDay();
    const { agent } = await waiter(host);
    const strangers = await Promise.all([1, 2, 3].map(() => person(ctx, 'stranger')));
    await cancel(owner, bookings[3]!);
    await offerOf(agent);
    const results = await Promise.all([
      ...strangers.slice(0, 2).map((s) => book(s.agent, host, times[3]!)),
      book(agent, host, times[3]!),
      book(strangers[2]!.agent, host, times[3]!),
    ]);
    expect(results.map((r) => r.status)).toEqual([409, 409, 201, 409]);
  });

  it('two people who claim a hold that just ran out: one gets it', async () => {
    const { host, owner, times, bookings } = await fullDay(quiet);
    const { agent, id } = await waiter(host, quiet);
    const { agent: stranger } = await person(quiet, 'stranger');
    await cancel(owner, bookings[0]!);
    await offerOf(agent);
    await runOut(quiet, id);
    const results = await Promise.all([agent, stranger].map((a) => book(a, host, times[0]!)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('several times that become free at once go to several people, one each', async () => {
    const { host, owner, times, bookings } = await fullDay();
    const line = [await waiter(host), await waiter(host), await waiter(host)];
    await Promise.all([cancel(owner, bookings[1]!), cancel(owner, bookings[2]!)]);
    const offers = await Promise.all(line.slice(0, 2).map((w) => offerOf(w.agent)));
    expect(offers.map((o) => o.startAt).sort()).toEqual([times[1], times[2]]);
    expect(await entries(line[2]!.agent)).toMatchObject([{ status: 'waiting', position: 1 }]);
  });

  it('joining while a time becomes free does not leave anybody waiting for it', async () => {
    const { host, owner, bookings } = await fullDay();
    const { agent } = await person(ctx, 'waiter');
    const [joined] = await Promise.all([join(agent, host), cancel(owner, bookings[0]!)]);
    if (joined.status === 201) await offerOf(agent);
    else expect(joined.body.error.code).toBe('SLOTS_AVAILABLE');
  });
});

describe('waiting ends', () => {
  it('when the person books that day by themselves', async () => {
    const { host, owner, times, bookings } = await fullDay(quiet);
    const { agent, id } = await waiter(host, quiet);
    await cancel(owner, bookings[0]!);
    await offerOf(agent);
    await cancel(owner, bookings[1]!);
    await book(agent, host, times[1]!).expect(201); // not the one that was offered
    const row = await quiet.db.execute({
      sql: 'SELECT status FROM waitlist_entries WHERE id = ?',
      args: [id],
    });
    expect(row.rows[0]!.status).toBe('booked');
    const { agent: stranger } = await person(quiet, 'stranger');
    expect(await freeSlots(stranger, host)).toEqual([times[0]]); // released
  });

  it('when the service is switched off or an account is suspended', async () => {
    const { host } = await fullDay();
    const one = await waiter(host);
    await host.agent.delete(`/api/v1/services/${host.serviceId}`).expect(204);
    expect(await entries(one.agent)).toMatchObject([{ status: 'closed', position: null }]);

    const full = await fullDay();
    const gone = await waiter(full.host);
    const stays = await waiter(full.host);
    const { agent: admin } = await loggedInAdmin(ctx, 'waitlist-admin@example.com');
    await admin.post(`/api/v1/admin/users/${gone.userId}/suspend`).expect(204);
    expect(await entries(stays.agent)).toMatchObject([{ status: 'waiting', position: 1 }]);
    await admin.post(`/api/v1/admin/users/${full.host.id}/suspend`).expect(204);
    // Their cancelled sessions are not offered to anybody.
    expect(await entries(stays.agent)).toMatchObject([{ status: 'closed', offer: null }]);
  });
});
