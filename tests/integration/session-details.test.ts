import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  book,
  freeSlots,
  openConsultant,
  type Agent,
  type Consultant,
} from '../booking-helpers.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';

const LINK = 'https://meet.example.com/abc';
let ctx: TestContext;
let ahead = 0;
let consultant: Consultant;
let customer: Agent;
let booking: { id: string; startAt: string; endAt: string };

beforeAll(async () => {
  ctx = await createTestContext({}, { clock: () => Date.now() + ahead });
  consultant = await openConsultant(ctx, 'details@example.com');
  customer = (await signedUpAgent(ctx, 'details-guest@example.com')).agent;
});
beforeEach(async () => {
  const [slot] = await freeSlots(customer, consultant);
  booking = (await book(customer, consultant, slot!).expect(201)).body.booking;
});
afterEach(async () => {
  ahead = 0;
  await customer.post(`/api/v1/bookings/${booking.id}/cancel`);
});
afterAll(async () => {
  await ctx.cleanup();
});

const setAgenda = (agent: Agent, agenda: unknown) =>
  agent.put(`/api/v1/bookings/${booking.id}/agenda`).send({ agenda });
const setLink = (agent: Agent, meetingLink: unknown) =>
  agent.put(`/api/v1/bookings/${booking.id}/meeting-link`).send({ meetingLink });
const read = async (agent: Agent) => {
  const { body } = await agent.get('/api/v1/bookings').expect(200);
  return body.bookings.find((b: { id: string }) => b.id === booking.id);
};

describe('agenda and meeting link', () => {
  it('each side writes one, both read both, and null removes it', async () => {
    await setAgenda(customer, '  My CV\nand more  ').expect(200, {
      agenda: 'My CV\nand more',
      meetingLink: null,
    });
    await setLink(consultant.agent, LINK).expect(200);
    for (const agent of [customer, consultant.agent]) {
      expect(await read(agent)).toMatchObject({
        agenda: 'My CV\nand more',
        meetingLink: LINK,
        canEditDetails: true,
      });
    }
    const file = await customer.get(`/api/v1/bookings/${booking.id}/calendar.ics`).expect(200);
    expect(file.text).toContain(`LOCATION:${LINK}`);
    expect(file.text).toContain('DESCRIPTION:Booked on SlotSync.\\n\\nMy CV\\nand more');
    expect(file.text).toContain('SEQUENCE:2');

    await setAgenda(customer, null).expect(200, { agenda: null, meetingLink: LINK });
    await setLink(consultant.agent, null).expect(200, { agenda: null, meetingLink: null });
  });

  it('refuses the other side, strangers, admins and visitors', async () => {
    await setAgenda(consultant.agent, 'Mine').expect(403);
    await setLink(customer, LINK).expect(403);
    const { agent: stranger } = await signedUpAgent(ctx, 'details-stranger@example.com');
    await setAgenda(stranger, 'Hello').expect(404);
    await setLink(stranger, LINK).expect(404);
    const { agent: admin } = await loggedInAdmin(ctx);
    await setAgenda(admin, 'Hello').expect(403);
    await request(ctx.app).put(`/api/v1/bookings/${booking.id}/agenda`).send({}).expect(401);
    expect(await read(customer)).toMatchObject({ agenda: null, meetingLink: null });
  });

  it('accepts https links only', async () => {
    for (const bad of [
      'http://meet.example.com/abc',
      'javascript:alert(1)',
      'data:text/html,hi',
      '//meet.example.com',
      'meet.example.com/abc',
      '',
      `https://meet.example.com/${'x'.repeat(500)}`,
    ]) {
      await setLink(consultant.agent, bad).expect(400);
    }
    const res = await setLink(consultant.agent, 'HTTPS://Meet.example.com/a\nb').expect(200);
    expect(res.body.meetingLink).toBe('https://meet.example.com/ab');
    await setAgenda(customer, ' ').expect(400);
    await setAgenda(customer, 'x'.repeat(1001)).expect(400);
  });

  it('can change during the session, but not after it or once cancelled', async () => {
    ahead = Date.parse(booking.startAt) - Date.now() + 60_000;
    await setLink(consultant.agent, LINK).expect(200);
    ahead = Date.parse(booking.endAt) - Date.now() + 1;
    await setLink(consultant.agent, null).expect(403);
    expect(await read(customer)).toMatchObject({ meetingLink: LINK, canEditDetails: false });
    ahead = 0;
    await customer.post(`/api/v1/bookings/${booking.id}/cancel`).expect(200);
    await setAgenda(customer, 'Too late').expect(403);
  });

  it('is also checked by the database', async () => {
    const update = ctx.db.execute({
      sql: 'UPDATE bookings SET meeting_link = ? WHERE id = ?',
      args: ['javascript:alert(1)', booking.id],
    });
    await expect(update).rejects.toThrow(/CHECK/);
  });
});
