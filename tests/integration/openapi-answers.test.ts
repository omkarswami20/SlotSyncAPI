import type request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { book, freeSlots, openConsultant, SLOT_DAY, type Agent } from '../booking-helpers.ts';
import { FakeService } from '../fake-service/fake-service.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';
import { differences, type ApiDocument } from '../openapi-check.ts';
import { fastOutbox, settled, until } from '../outbox-helpers.ts';

const service = new FakeService();
let ctx: TestContext;
let doc: ApiDocument;
/** What time the app thinks it is. */
let ahead = 0;
beforeAll(async () => {
  const env = { ...fastOutbox(await service.listen()), LLM_API_KEY: 'k', LLM_MODEL: 'm' };
  ctx = await createTestContext(env, { clock: () => Date.now() + ahead });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await ctx.cleanup();
  await service.close();
});

/** JSON replies that the document describes, as `GET /bookings 200`. */
const documented = () =>
  Object.entries(doc.paths).flatMap(([path, operations]) =>
    Object.entries(operations).flatMap(([method, operation]) =>
      Object.entries(operation.responses ?? {})
        .filter(([status, r]) => status < '300' && r.content?.['application/json']?.schema)
        .map(([status]) => `${method.toUpperCase()} ${path} ${status}`),
    ),
  );

it('every JSON answer is exactly what the OpenAPI document says', async () => {
  const { agent: admin } = await loggedInAdmin(ctx);
  doc = (await admin.get('/openapi.json').expect(200)).body;
  const checked = new Set<string>();

  /** Sends a request and compares the reply. `route` is the path in the document. */
  const call = async (
    agent: Agent,
    route: string,
    { id = '', query = '', body }: { id?: string; query?: string; body?: object } = {},
  ) => {
    const [method, path, status] = route.split(' ') as [string, string, string];
    const schema =
      doc.paths[path]?.[method.toLowerCase()]?.responses[status]?.content?.['application/json']
        ?.schema;
    expect(schema, `${route} is documented`).toBeDefined();
    const base = path === '/health' || path === '/ready' ? '' : '/api/v1';
    const url = `${base}${path.replace('{id}', id)}${query}`;
    const send = agent[method.toLowerCase() as 'get' | 'post' | 'put' | 'patch'](url);
    const res: request.Response = await (body ? send.send(body) : send);
    expect(res.status, `${route}: ${res.text}`).toBe(Number(status));
    // Errors have `details` only for invalid fields, and only a consultant sees the split of the fee.
    expect
      .soft(differences(doc, schema!, res.body, ['details', 'commissionInr', 'earningsInr']), route)
      .toEqual([]);
    checked.add(route);
    return res.body;
  };

  const host = await openConsultant(ctx, 'host@example.com', 'Asia/Kolkata');
  const { agent: guest } = await signedUpAgent(ctx, 'guest@example.com');
  const { agent: waiter } = await signedUpAgent(ctx, 'waiter@example.com');
  const query = `?consultantId=${host.id}&serviceId=${host.serviceId}&from=${SLOT_DAY}&to=${SLOT_DAY}`;

  // Accounts
  const person = { fullName: 'New Person', password: 'Passw0rd!long' };
  await call(guest, 'GET /health 200');
  await call(guest, 'GET /ready 200');
  const { agent: other } = await signedUpAgent(ctx, 'other@example.com');
  const register = (email: string) => ({ body: { ...person, email } });
  await call(other, 'POST /auth/register 201', register('a@example.com'));
  await call(other, 'POST /auth/login 200', {
    body: { email: 'a@example.com', password: person.password },
  });
  await call(guest, 'GET /auth/me 200');
  await call(guest, 'PATCH /auth/me 200', { body: { timezone: 'Europe/London' } });
  const about = { headline: 'Career coach', bio: 'Ten years of coaching engineers.' };
  const { application } = await call(other, 'POST /consultant-applications 201', { body: about });
  await admin
    .post(`/api/v1/admin/consultant-applications/${application.id}/reject`)
    .send({ reason: 'Not yet.' })
    .expect(204);
  await call(other, 'GET /consultant-applications/mine 200');
  await call(other, 'POST /auth/register-consultant 201', {
    body: { ...person, ...about, email: 'b@example.com' },
  });
  await call(admin, 'GET /admin/consultant-applications 200');
  await call(admin, 'GET /admin/users 200');

  // Offers and hours
  await call(host.agent, 'PATCH /services/{id} 200', { id: host.serviceId, body: { priceInr: 9 } });
  await call(host.agent, 'POST /services 201', { body: { name: 'Second', durationMinutes: 30 } });
  await call(host.agent, 'GET /services/mine 200');
  await call(guest, 'GET /services/catalog 200');
  const hours = { weekday: 1, start: '09:00', end: '13:00' };
  await call(host.agent, 'GET /availability/mine 200');
  await call(host.agent, 'GET /availability/settings 200');
  await call(host.agent, 'PUT /availability/settings 200', {
    body: { bufferMinutes: 0, minNoticeMinutes: 0 },
  });
  await call(host.agent, 'PUT /consultants/me/profile 200', { body: about });
  await call(host.agent, 'GET /consultants/me/profile 200');

  // Bookings, until the day is full
  await call(guest, 'GET /bookings/slots 200', { query });
  const ids: string[] = [];
  for (const startAt of await freeSlots(guest, host)) {
    const body = { serviceId: host.serviceId, startAt };
    ids.push((await call(guest, 'POST /bookings 201', { body })).booking.id);
  }
  const [first, second] = ids as [string, string];
  await call(guest, 'GET /bookings 200');
  await call(host.agent, 'GET /bookings 200');
  await call(guest, 'GET /bookings/{id}/slots 200', {
    id: first,
    query: `?from=${SLOT_DAY}&to=${SLOT_DAY}`,
  });
  await call(guest, 'PUT /bookings/{id}/agenda 200', { id: first, body: { agenda: 'My CV' } });
  await call(host.agent, 'PUT /bookings/{id}/meeting-link 200', {
    id: first,
    body: { meetingLink: 'https://meet.example.com/a' },
  });
  await call(host.agent, 'POST /availability/exceptions 201', {
    body: { date: SLOT_DAY, hours: [{ start: '09:00', end: '12:00' }] },
  });
  await call(host.agent, 'GET /availability/exceptions 200');

  // Waiting, and an offer
  await call(waiter, 'POST /waitlist 201', { body: { serviceId: host.serviceId, date: SLOT_DAY } });
  const entry = (await call(waiter, 'GET /waitlist 200')).entries[0];
  expect(entry.status).toBe('waiting');
  await call(guest, 'POST /bookings/{id}/cancel 200', { id: second });
  await until(async () => (await call(waiter, 'GET /waitlist 200')).entries[0].offer);
  await book(waiter, host, (await freeSlots(waiter, host))[0]!).expect(201);
  const free = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10);
  const later = await guest.get(`/api/v1/bookings/${first}/slots?from=${free}&to=${free}`);
  await call(guest, 'POST /bookings/{id}/reschedule 200', {
    id: first,
    body: { startAt: later.body.slots[0].startAt },
  });
  await call(host.agent, 'PUT /availability/mine 200', {
    body: { timezone: 'Asia/Kolkata', rules: [hours] },
  });

  // Messages
  await settled(ctx.db, first);
  await settled(ctx.db, second);
  const inbox = await call(guest, 'GET /notifications 200');
  expect(inbox.notifications.length).toBeGreaterThan(0);
  const { id } = inbox.notifications[0];
  await call(guest, 'POST /notifications/{id}/read 200', { id });
  await call(guest, 'POST /notifications/read-all 200');
  await call(guest, 'GET /notifications/preferences 200');
  await call(guest, 'PUT /notifications/preferences 200', { body: { reminderEmails: false } });
  await call(admin, 'GET /admin/notifications/stats 200');
  service.notifications[0]!.status = 'failed';
  const failed = await call(admin, 'GET /admin/notifications/failed 200');
  await call(admin, 'POST /admin/notifications/{id}/retry 202', {
    id: failed.notifications[0].id,
  });

  // AI, with a model that is not real
  await call(guest, 'GET /ai/status 200');
  const toFake = globalThis.fetch;
  vi.stubGlobal('fetch', async () =>
    Response.json({ choices: [{ message: { content: '{"date":null,"option":1}' } }] }),
  );
  await call(guest, 'POST /ai/parse-booking-request 200', {
    body: { text: 'a career call please', timeZone: 'UTC' },
  });
  vi.stubGlobal('fetch', toFake);

  // After the sessions
  ahead = 5 * 86_400_000;
  await call(guest, 'POST /bookings/{id}/review 201', {
    id: ids[2]!,
    body: { rating: 5, comment: 'Great' },
  });
  await call(guest, 'GET /consultants/{id}/reviews 200', { id: host.id });
  await call(guest, 'GET /consultants/{id} 200', { id: host.id });
  await call(guest, 'GET /consultants 200');
  await guest.put(`/api/v1/consultants/${host.id}/favourite`).expect(204);
  await call(guest, 'GET /consultants/{id}/favourite 200', { id: host.id });
  await call(host.agent, 'GET /consultants/me/earnings 200');
  await call(admin, 'GET /bookings/platform-earnings 200');
  await call(admin, 'GET /admin/audit-log 200');

  // Errors have one shape
  await call(guest, 'POST /bookings 400', { body: {} });
  await call(guest, 'GET /consultants/{id} 404', { id: '00000000-0000-4000-8000-000000000000' });

  expect(documented().filter((route) => !checked.has(route))).toEqual([]);
});
