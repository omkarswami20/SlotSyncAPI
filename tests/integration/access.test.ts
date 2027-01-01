import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { book, freeSlots, openConsultant, SLOT_DAY, type Agent } from '../booking-helpers.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';

const ID = '00000000-0000-4000-8000-000000000000';
const ROLES = ['applicant', 'customer', 'consultant', 'admin'] as const;
type Who = (typeof ROLES)[number];

/**
 * Who may call what, written by hand and not taken from the code, so that a change of a permission has
 * to be made twice. The first test fails for a route that is missing here.
 */
const PEOPLE: readonly Who[] = ['customer', 'consultant'];
const ACCESS: Record<string, readonly Who[] | 'everybody'> = {
  'GET /health': 'everybody',
  'GET /ready': 'everybody',
  'GET /metrics': 'everybody', // has its own token, see metrics.test.ts
  'POST /auth/register': 'everybody',
  'POST /auth/register-consultant': 'everybody',
  'POST /auth/login': 'everybody',
  'POST /auth/logout': 'everybody',
  'GET /consultants/{id}': 'everybody',
  'GET /consultants/{id}/reviews': 'everybody',

  'GET /auth/me': ROLES,
  'PATCH /auth/me': ROLES,
  'POST /auth/change-password': ROLES,
  'GET /live': ROLES,
  'GET /notifications': ROLES,
  'GET /notifications/preferences': ROLES,
  'PUT /notifications/preferences': ROLES,
  'POST /notifications/read-all': ROLES,
  'POST /notifications/{id}/read': ROLES,

  'POST /consultant-applications': ['applicant', 'customer'],
  'GET /consultant-applications/mine': ['applicant', 'customer', 'consultant'],

  'GET /consultants': ['customer'],
  'GET /services/catalog': ['customer'],
  'GET /ai/status': ['customer'],
  'POST /ai/parse-booking-request': ['customer'],
  'GET /bookings/slots': ['customer'],
  'POST /bookings': ['customer'],
  'POST /bookings/{id}/review': ['customer'],
  'GET /consultants/{id}/favourite': ['customer'],
  'PUT /consultants/{id}/favourite': ['customer'],
  'DELETE /consultants/{id}/favourite': ['customer'],
  'GET /waitlist': ['customer'],
  'POST /waitlist': ['customer'],
  'DELETE /waitlist/{id}': ['customer'],

  'GET /bookings': PEOPLE,
  'GET /bookings/{id}/slots': PEOPLE,
  'POST /bookings/{id}/reschedule': PEOPLE,
  'POST /bookings/{id}/cancel': PEOPLE,
  'GET /bookings/{id}/calendar.ics': PEOPLE,
  'PUT /bookings/{id}/agenda': PEOPLE,
  'PUT /bookings/{id}/meeting-link': PEOPLE,

  'GET /services/mine': ['consultant'],
  'POST /services': ['consultant'],
  'PATCH /services/{id}': ['consultant'],
  'DELETE /services/{id}': ['consultant'],
  'GET /availability/mine': ['consultant'],
  'PUT /availability/mine': ['consultant'],
  'GET /availability/settings': ['consultant'],
  'PUT /availability/settings': ['consultant'],
  'GET /availability/exceptions': ['consultant'],
  'POST /availability/exceptions': ['consultant'],
  'DELETE /availability/exceptions/{id}': ['consultant'],
  'GET /consultants/me/profile': ['consultant'],
  'PUT /consultants/me/profile': ['consultant'],
  'GET /consultants/me/earnings': ['consultant'],
  'GET /consultants/me/earnings.csv': ['consultant'],

  'GET /admin/users': ['admin'],
  'POST /admin/users/{id}/suspend': ['admin'],
  'POST /admin/users/{id}/unsuspend': ['admin'],
  'GET /admin/consultant-applications': ['admin'],
  'POST /admin/consultant-applications/{id}/approve': ['admin'],
  'POST /admin/consultant-applications/{id}/reject': ['admin'],
  'GET /admin/notifications/failed': ['admin'],
  'GET /admin/notifications/stats': ['admin'],
  'POST /admin/notifications/{id}/retry': ['admin'],
  'GET /admin/audit-log': ['admin'],
  'GET /bookings/platform-earnings': ['admin'],
};
const PROTECTED = Object.entries(ACCESS).filter(([, who]) => who !== 'everybody');

let ctx: TestContext;
const agents = {} as Record<Who, Agent>;

beforeAll(async () => {
  ctx = await createTestContext({ DOCS_ENABLED: 'true' });
  agents.customer = (await signedUpAgent(ctx, 'customer@example.com')).agent;
  agents.admin = (await loggedInAdmin(ctx)).agent;
  for (const who of ['applicant', 'consultant'] as const) {
    const agent = request.agent(ctx.app);
    await agent
      .post('/api/v1/auth/register-consultant')
      .send({
        fullName: 'Test Consultant',
        email: `${who}@example.com`,
        password: 'Passw0rd!long',
        headline: 'Career coach',
        bio: 'Ten years of helping engineers plan their careers and prepare for interviews.',
      })
      .expect(201);
    agents[who] = agent;
  }
  const mine = await agents.consultant.get('/api/v1/consultant-applications/mine');
  const { id } = mine.body.applications[0];
  await agents.admin.post(`/api/v1/admin/consultant-applications/${id}/approve`).expect(204);
});
afterAll(async () => {
  await ctx.cleanup();
});

/** Calls a route with an id that belongs to nobody and an empty body, so that nothing changes. */
async function statusOf(agent: Agent, route: string): Promise<number> {
  const [method, path] = route.split(' ') as [string, string];
  // An open stream would never answer: a wrong query is refused after the permission check.
  const url = `/api/v1${path.replace('{id}', ID)}${path === '/live' ? '?consultantId=x' : ''}`;
  const name = method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
  const call = agent[name](url);
  return (await (method === 'GET' || method === 'DELETE' ? call : call.send({}))).status;
}

it('lists every route of the API', async () => {
  const { body } = await request(ctx.app).get('/openapi.json').expect(200);
  const routes = Object.entries(body.paths as Record<string, object>).flatMap(([path, methods]) =>
    Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
  );
  expect(routes.sort()).toEqual(Object.keys(ACCESS).sort());
});

describe('a route that needs a login', () => {
  it.each(PROTECTED)('%s', async (route, allowed) => {
    expect(await statusOf(request.agent(ctx.app), route)).toBe(401);
    for (const who of ROLES) {
      const status = await statusOf(agents[who], route);
      if (allowed.includes(who)) expect([401, 403], `${who} may`).not.toContain(status);
      else expect(status, `${who} may not`).toBe(403);
    }
  });
});

describe('the right role is not enough for what belongs to somebody else', () => {
  it('bookings, services, days off and waiting', async () => {
    const host = await openConsultant(ctx, 'host@example.com');
    const rival = await openConsultant(ctx, 'rival@example.com');
    const { agent: guest } = await signedUpAgent(ctx, 'guest@example.com');
    const [startAt, later] = await freeSlots(guest, host);
    const { id } = (await book(guest, host, startAt!).expect(201)).body.booking;
    const day = { date: SLOT_DAY, hours: [{ start: '09:00', end: '10:00' }] };
    const off = await host.agent.post('/api/v1/availability/exceptions').send(day).expect(201);
    const { agent: waiting } = await signedUpAgent(ctx, 'waiting@example.com');
    const line = { serviceId: host.serviceId, date: SLOT_DAY };
    const { entry } = (await waiting.post('/api/v1/waitlist').send(line).expect(201)).body;

    for (const stranger of [agents.customer, rival.agent]) {
      await stranger.post(`/api/v1/bookings/${id}/cancel`).expect(404);
      await stranger.post(`/api/v1/bookings/${id}/reschedule`).send({ startAt: later }).expect(404);
      await stranger
        .get(`/api/v1/bookings/${id}/slots?from=${SLOT_DAY}&to=${SLOT_DAY}`)
        .expect(404);
      await stranger.get(`/api/v1/bookings/${id}/calendar.ics`).expect(404);
      await stranger.put(`/api/v1/bookings/${id}/agenda`).send({ agenda: 'Mine' }).expect(404);
      const link = { meetingLink: 'https://example.com/trap' };
      await stranger.put(`/api/v1/bookings/${id}/meeting-link`).send(link).expect(404);
      const list = await stranger.get('/api/v1/bookings').expect(200);
      expect(list.body.bookings).toEqual([]);
    }
    await agents.customer.post(`/api/v1/bookings/${id}/review`).send({ rating: 1 }).expect(404);
    await rival.agent.patch(`/api/v1/services/${host.serviceId}`).send({ priceInr: 0 }).expect(404);
    await rival.agent.delete(`/api/v1/services/${host.serviceId}`).expect(404);
    await rival.agent
      .delete(`/api/v1/availability/exceptions/${off.body.exception.id}`)
      .expect(404);
    await agents.customer.delete(`/api/v1/waitlist/${entry.id}`).expect(404);

    // Each side of a booking has its own part of it.
    await host.agent.put(`/api/v1/bookings/${id}/agenda`).send({ agenda: 'Mine' }).expect(403);
    const link = { meetingLink: 'https://example.com/call' };
    await guest.put(`/api/v1/bookings/${id}/meeting-link`).send(link).expect(403);

    const mine = await guest.get('/api/v1/bookings').expect(200);
    expect(mine.body.bookings).toMatchObject([
      { id, status: 'confirmed', agenda: null, meetingLink: null },
    ]);
  });
});
