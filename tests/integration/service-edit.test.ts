import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { book, freeSlots, openConsultant, reschedule, SLOT_DAY } from '../booking-helpers.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';
import { until } from '../outbox-helpers.ts';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.cleanup());

describe('PATCH /services/:id', () => {
  it('changes only what is sent, for the owner of an active service', async () => {
    const host = await openConsultant(ctx, 'edit@example.com');
    const other = await openConsultant(ctx, 'edit-other@example.com');
    const url = `/api/v1/services/${host.serviceId}`;
    const res = await host.agent.patch(url).send({ priceInr: 0 }).expect(200);
    expect(res.body.service).toMatchObject({
      id: host.serviceId,
      name: 'Career call',
      durationMinutes: 60,
      priceInr: 0,
      active: true,
    });
    await host.agent.patch(url).send({}).expect(400);
    await host.agent.patch(url).send({ durationMinutes: 17 }).expect(400);
    await other.agent.patch(url).send({ name: 'Mine now' }).expect(404);
    await host.agent.delete(url).expect(204);
    await host.agent.patch(url).send({ name: 'Back again' }).expect(404);
  });

  it('leaves booked sessions as they were agreed', async () => {
    const host = await openConsultant(ctx, 'agreed@example.com');
    const { agent } = await signedUpAgent(ctx, 'agreed-guest@example.com');
    const [first] = await freeSlots(agent, host);
    const { body } = await book(agent, host, first!).expect(201);
    await host.agent
      .patch(`/api/v1/services/${host.serviceId}`)
      .send({ name: 'Short call', durationMinutes: 30, priceInr: 900 })
      .expect(200);

    const list = (await agent.get('/api/v1/bookings').expect(200)).body.bookings;
    expect(list[0]).toMatchObject({
      endAt: body.booking.endAt,
      priceInr: 500,
      service: { name: 'Short call', durationMinutes: 60 },
    });
    // Moving it keeps the hour; a new booking gets half an hour.
    const target = `${SLOT_DAY}T11:00:00.000Z`;
    const moved = await reschedule(agent, body.booking.id, target).expect(200);
    expect(moved.body.booking.endAt).toBe(`${SLOT_DAY}T12:00:00.000Z`);
    const [next] = await freeSlots(agent, host);
    const short = await book(agent, host, next!).expect(201);
    expect(Date.parse(short.body.booking.endAt) - Date.parse(next!)).toBe(30 * 60_000);
  });

  it('gives somebody with an offer a new one that fits the new length', async () => {
    const host = await openConsultant(ctx, 'length@example.com');
    const { agent: owner } = await signedUpAgent(ctx, 'length-owner@example.com');
    const ids: string[] = [];
    for (const t of await freeSlots(owner, host)) {
      ids.push((await book(owner, host, t).expect(201)).body.booking.id);
    }
    const { agent } = await signedUpAgent(ctx, 'length-waiter@example.com');
    await agent
      .post('/api/v1/waitlist')
      .send({ serviceId: host.serviceId, date: SLOT_DAY })
      .expect(201);
    await owner.post(`/api/v1/bookings/${ids[0]}/cancel`).expect(200);
    const offerMinutes = async () => {
      const { offer } = (await agent.get('/api/v1/waitlist').expect(200)).body.entries[0];
      return offer && (Date.parse(offer.endAt) - Date.parse(offer.startAt)) / 60_000;
    };
    await until(async () => (await offerMinutes()) === 60);
    await host.agent
      .patch(`/api/v1/services/${host.serviceId}`)
      .send({ durationMinutes: 30 })
      .expect(200);
    await until(async () => (await offerMinutes()) === 30);
  });
});

it('an applicant sees why the answer was no', async () => {
  const { agent: admin } = await loggedInAdmin(ctx, 'reason-admin@example.com');
  const rejected = async (email: string, body?: object) => {
    const { agent } = await signedUpAgent(ctx, email);
    const { application } = (
      await agent
        .post('/api/v1/consultant-applications')
        .send({ headline: 'Career coach', bio: 'Ten years of coaching engineers.' })
        .expect(201)
    ).body;
    expect(application.rejectionReason).toBeNull();
    const url = `/api/v1/admin/consultant-applications/${application.id}/reject`;
    await (body ? admin.post(url).send(body) : admin.post(url)).expect(204);
    const mine = await agent.get('/api/v1/consultant-applications/mine').expect(200);
    return mine.body.applications[0];
  };
  const why = 'Please tell us more about your experience.';
  expect(await rejected('why@example.com', { reason: why })).toMatchObject({
    status: 'rejected',
    rejectionReason: why,
  });
  expect((await rejected('no-body@example.com')).rejectionReason).toBeNull();
  expect((await rejected('empty@example.com', { reason: ' ' })).rejectionReason).toBeNull();
});
