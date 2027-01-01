import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { book, freeSlots, openConsultant, reschedule, type Agent } from '../booking-helpers.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.cleanup();
});

const path = (id: string) => `/api/v1/bookings/${id}/calendar.ics`;
const stamp = (iso: string) => iso.replace(/[-:]|\.\d{3}/g, '');
async function download(agent: Agent, id: string) {
  const res = await agent
    .get(path(id))
    .expect(200)
    .expect('Content-Type', /^text\/calendar/);
  expect(res.headers['content-disposition']).toBe('attachment; filename="session.ics"');
  return res.text.split('\r\n');
}

it('describes the same event after a move and a cancellation', async () => {
  const consultant = await openConsultant(ctx, 'calendar@example.com');
  const { agent: customer } = await signedUpAgent(ctx, 'calendar-guest@example.com');
  await customer.patch('/api/v1/auth/me').send({ fullName: 'Rao; Asha, Dr' }).expect(200);
  const [first, second] = await freeSlots(customer, consultant);
  const { booking } = (await book(customer, consultant, first!).expect(201)).body;
  const uid = `UID:${booking.id}@slotsync`;

  const original = await download(customer, booking.id);
  expect(original).toEqual(
    expect.arrayContaining([uid, 'SEQUENCE:0', `DTSTART:${stamp(first!)}`, 'STATUS:CONFIRMED']),
  );
  expect(original).toContain('SUMMARY:Career call with Test User');
  const theirs = await download(consultant.agent, booking.id);
  expect(theirs).toContain('SUMMARY:Career call with Rao\\; Asha\\, Dr');
  expect(theirs.join('\n')).not.toMatch(/@example\.com/);

  await reschedule(customer, booking.id, second!).expect(200);
  expect(await download(customer, booking.id)).toEqual(
    expect.arrayContaining([uid, 'SEQUENCE:1', `DTSTART:${stamp(second!)}`]),
  );
  await consultant.agent.post(`/api/v1/bookings/${booking.id}/cancel`).expect(200);
  expect(await download(customer, booking.id)).toEqual(
    expect.arrayContaining([uid, 'SEQUENCE:2', 'STATUS:CANCELLED']),
  );
});

it('is for the two people of the booking only', async () => {
  const consultant = await openConsultant(ctx, 'private-calendar@example.com');
  const { agent: customer } = await signedUpAgent(ctx, 'owner@example.com');
  const [slot] = await freeSlots(customer, consultant);
  const { booking } = (await book(customer, consultant, slot!).expect(201)).body;
  const { agent: stranger } = await signedUpAgent(ctx, 'stranger@example.com');
  const { agent: admin } = await loggedInAdmin(ctx);
  await stranger.get(path(booking.id)).expect(404);
  await admin.get(path(booking.id)).expect(403);
  await request(ctx.app).get(path(booking.id)).expect(401);
});
