import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  book,
  freeSlots,
  openConsultant,
  reschedule,
  SLOT_DAY,
  type Consultant,
} from '../booking-helpers.ts';
import { FakeService } from '../fake-service/fake-service.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';
import { expectStreams, login, openStream } from '../live-helpers.ts';
import { fastOutbox, until } from '../outbox-helpers.ts';

const service = new FakeService();
let ctx: TestContext;
let url: string;
let host: Consultant;
const open: { close: () => void }[] = [];

beforeAll(async () => {
  const env = { ...fastOutbox(await service.listen()), LIVE_HEARTBEAT_MS: '100' };
  ctx = await createTestContext(env);
  url = await ctx.listen();
  host = await openConsultant(ctx, 'live-host@example.com');
});
afterEach(async () => {
  for (const stream of open.splice(0)) stream.close();
  await expectStreams(ctx, 0);
});
afterAll(async () => {
  await ctx.cleanup();
  await service.close();
});

/** Somebody with a page open. */
async function watcher(email: string, query = '') {
  const cookie = await login(url, email);
  const stream = await openStream(url, cookie, query);
  open.push(stream);
  return { stream, cookie };
}
const watchHost = () => `?consultantId=${host.id}`;
const post = (path: string, cookie: string, body?: unknown) =>
  fetch(`${url}/api/v1${path}`, {
    method: 'POST',
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

describe('live updates', () => {
  it('tell an open booking page that a slot was taken, moved or freed, and not by whom', async () => {
    const { agent: guest, user } = await signedUpAgent(ctx, 'live-guest@example.com');
    await signedUpAgent(ctx, 'live-viewer@example.com');
    const { stream } = await watcher('live-viewer@example.com', watchHost());
    expect(stream.headers.get('content-type')).toBe('text/event-stream');
    expect(stream.headers.get('cache-control')).toMatch(/no-cache/);
    await stream.next('ready');

    const [first, second] = await freeSlots(guest, host);
    const { body } = await book(guest, host, first!).expect(201);
    expect((await stream.next('slots')).data).toEqual({ consultantId: host.id });
    await reschedule(guest, body.booking.id, second!).expect(200);
    await stream.next('slots');
    await guest.post(`/api/v1/bookings/${body.booking.id}/cancel`).expect(200);
    await stream.next('slots');

    // Nothing else came, so nothing that names the booking or the person.
    expect(stream.events).toEqual([]);
    expect(user.id).not.toBe(host.id);
  });

  it('tell both people about their booking and the bell about its message', async () => {
    const { agent: guest } = await signedUpAgent(ctx, 'bell-guest@example.com');
    const { stream: mine } = await watcher('bell-guest@example.com');
    const { stream: hosts } = await watcher('live-host@example.com');
    const [first] = await freeSlots(guest, host);
    const { body } = await book(guest, host, first!).expect(201);
    for (const stream of [mine, hosts]) {
      expect((await stream.next('bookings')).data).toEqual({ bookingId: body.booking.id });
      await stream.next('notifications');
    }
    await hosts.next('slots'); // the consultant's own calendar, without asking for it

    await guest.put(`/api/v1/bookings/${body.booking.id}/agenda`).send({ agenda: 'My CV' });
    await hosts.next('bookings');
    await guest.post('/api/v1/notifications/read-all').expect(200);
    await mine.next('notifications'); // for the other tabs
    await guest.post(`/api/v1/bookings/${body.booking.id}/cancel`).expect(200);
  });

  it('tell about changed hours and about a decision on an application', async () => {
    await signedUpAgent(ctx, 'hours-viewer@example.com');
    const { stream } = await watcher('hours-viewer@example.com', watchHost());
    await stream.next('ready');
    const day = { date: SLOT_DAY, hours: [{ start: '10:00', end: '12:00' }] };
    const saved = await host.agent.post('/api/v1/availability/exceptions').send(day).expect(201);
    await stream.next('slots');
    const exception = `/api/v1/availability/exceptions/${saved.body.exception.id}`;
    await host.agent.delete(exception).expect(204);
    await stream.next('slots');

    const { agent } = await signedUpAgent(ctx, 'live-applicant@example.com');
    const { body } = await agent
      .post('/api/v1/consultant-applications')
      .send({ headline: 'Yoga teacher', bio: 'Twelve years of teaching yoga to beginners.' })
      .expect(201);
    const { stream: applicant } = await watcher('live-applicant@example.com');
    const { agent: admin } = await loggedInAdmin(ctx, 'live-admin@example.com');
    const url = `/api/v1/admin/consultant-applications/${body.application.id}/reject`;
    await admin.post(url).expect(204);
    await applicant.next('account');
  });
});

describe('who may listen', () => {
  it('needs a login, and only consultants can be watched', async () => {
    expect((await openStream(url, 'sid=nope')).status).toBe(401);
    const { agent: guest, user } = await signedUpAgent(ctx, 'watched@example.com');
    await signedUpAgent(ctx, 'stalker@example.com');
    const cookie = await login(url, 'stalker@example.com');
    // Otherwise a consultant who knows a customer's id could see when that person books elsewhere.
    expect((await openStream(url, cookie, `?consultantId=${user.id}`)).status).toBe(404);
    expect((await openStream(url, cookie, '?consultantId=x')).status).toBe(400);
    expect(ctx.liveStreams()).toBe(0);

    // A consultant without a customer account cannot watch another consultant.
    await ctx.db.execute({
      sql: "DELETE FROM user_roles WHERE user_id = ? AND role = 'customer'",
      args: [host.id],
    });
    const other = await openConsultant(ctx, 'other-host@example.com');
    const hostCookie = await login(url, 'live-host@example.com');
    expect((await openStream(url, hostCookie, `?consultantId=${other.id}`)).status).toBe(403);
    const own = await openStream(url, hostCookie, watchHost());
    open.push(own);
    expect(own.status).toBe(200);
    await guest.get('/api/v1/auth/me').expect(200);
  });

  it('stops at four streams per person, and a closed one makes room', async () => {
    await signedUpAgent(ctx, 'many-tabs@example.com');
    const cookie = await login(url, 'many-tabs@example.com');
    const tabs = await Promise.all([1, 2, 3, 4].map(() => openStream(url, cookie)));
    open.push(...tabs);
    expect(tabs.map((t) => t.status)).toEqual([200, 200, 200, 200]);
    expect((await openStream(url, cookie)).status).toBe(429);
    tabs[0]!.close();
    await expectStreams(ctx, 3);
    const next = await openStream(url, cookie);
    open.push(next);
    expect(next.status).toBe(200);
  });
});

describe('a stream ends', () => {
  const endOf = async (stream: Awaited<ReturnType<typeof watcher>>['stream']) => {
    const { data } = await stream.next('end');
    await until(async () => stream.ended);
    return data.reason;
  };

  it('when its session logs out, and the other device stays connected', async () => {
    await signedUpAgent(ctx, 'two-devices@example.com');
    const phone = await watcher('two-devices@example.com');
    const laptop = await watcher('two-devices@example.com');
    expect((await post('/auth/logout', phone.cookie)).status).toBe(204);
    expect(await endOf(phone.stream)).toBe('session_ended');
    await until(async () => laptop.stream.comments > 1);
    expect(laptop.stream.ended).toBe(false);
  });

  it('on the other devices after a new password', async () => {
    const { password } = await signedUpAgent(ctx, 'new-password@example.com');
    const phone = await watcher('new-password@example.com');
    const laptop = await watcher('new-password@example.com');
    const res = await post('/auth/change-password', laptop.cookie, {
      currentPassword: password,
      newPassword: 'Another-Passw0rd!',
    });
    expect(res.status).toBe(204);
    expect(await endOf(phone.stream)).toBe('session_ended');
    expect(laptop.stream.ended).toBe(false);
  });

  it('when an admin suspends the account', async () => {
    const { user } = await signedUpAgent(ctx, 'suspended@example.com');
    const { stream } = await watcher('suspended@example.com');
    const { agent: admin } = await loggedInAdmin(ctx, 'live-suspender@example.com');
    await admin.post(`/api/v1/admin/users/${user.id}/suspend`).expect(204);
    expect(await endOf(stream)).toBe('session_ended');
  });

  it('when the session is gone without an announcement, such as an expired one', async () => {
    const { user } = await signedUpAgent(ctx, 'expired@example.com');
    const { stream } = await watcher('expired@example.com');
    await ctx.db.execute({
      sql: 'UPDATE sessions SET expires_at = 1 WHERE user_id = ?',
      args: [user.id],
    });
    expect(await endOf(stream)).toBe('session_ended');
  });

  it('when the server stops, which does not wait for it', async () => {
    const other = await createTestContext();
    const otherUrl = await other.listen();
    await signedUpAgent(other, 'staying@example.com');
    const stream = await openStream(otherUrl, await login(otherUrl, 'staying@example.com'));
    await stream.next('ready');
    const started = Date.now();
    await other.stop();
    expect(Date.now() - started).toBeLessThan(1000);
    expect((await stream.next('end')).data).toEqual({ reason: 'server_stopping' });
    await until(async () => stream.ended);
  });
});
