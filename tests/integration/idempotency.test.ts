import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  book,
  freeSlots,
  openConsultant,
  reschedule,
  type Consultant,
} from '../booking-helpers.ts';
import { createTestContext, signedUpAgent, type TestContext } from '../helpers.ts';

const DAY = 24 * 60 * 60_000;
let ctx: TestContext;
let host: Consultant;
/** How far the app's clock is ahead of the real one. */
let ahead = 0;
beforeAll(async () => {
  ctx = await createTestContext({}, { clock: () => Date.now() + ahead });
  host = await openConsultant(ctx, 'host@example.com');
});
afterAll(async () => {
  await ctx.cleanup();
});

let people = 0;
async function guest() {
  const { agent } = await signedUpAgent(ctx, `guest-${++people}@example.com`);
  return { agent, times: await freeSlots(agent, host) };
}
const total = async (agent: Awaited<ReturnType<typeof guest>>['agent']) =>
  (await agent.get('/api/v1/bookings').expect(200)).body.total;

describe('booking with an Idempotency-Key', () => {
  it('answers a repeated request with the first booking, as it is now', async () => {
    const { agent, times } = await guest();
    const key = randomUUID();
    const first = await book(agent, host, times[0]!).set('Idempotency-Key', key).expect(201);
    expect(first.headers['idempotency-replayed']).toBeUndefined();

    const again = await book(agent, host, times[0]!).set('Idempotency-Key', key).expect(201);
    expect(again.headers['idempotency-replayed']).toBe('true');
    expect(again.body).toEqual(first.body);

    await reschedule(agent, first.body.booking.id, times[1]!).expect(200);
    const later = await book(agent, host, times[0]!).set('Idempotency-Key', key).expect(201);
    expect(later.body.booking).toMatchObject({ id: first.body.booking.id, startAt: times[1] });
    expect(await total(agent)).toBe(1);
    await agent.post(`/api/v1/bookings/${first.body.booking.id}/cancel`).expect(200);
  });

  it('books once when the same request arrives five times at once', async () => {
    const { agent, times } = await guest();
    const key = randomUUID();
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => book(agent, host, times[0]!).set('Idempotency-Key', key)),
    );
    expect(answers.map((a) => a.status)).toEqual([201, 201, 201, 201, 201]);
    const ids = new Set(answers.map((a) => a.body.booking.id));
    expect(ids.size).toBe(1);
    expect(answers.filter((a) => a.headers['idempotency-replayed'] !== 'true')).toHaveLength(1);
    expect(await total(agent)).toBe(1);
    await agent.post(`/api/v1/bookings/${[...ids][0]}/cancel`).expect(200);
  });

  it('refuses the key for another booking, also when both arrive together', async () => {
    const { agent, times } = await guest();
    const key = randomUUID();
    const answers = await Promise.all(
      [times[0]!, times[1]!].map((t) => book(agent, host, t).set('Idempotency-Key', key)),
    );
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
    expect(answers.find((a) => a.status === 409)!.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await total(agent)).toBe(1);
    const won = answers.find((a) => a.status === 201)!.body.booking.id;
    await agent.post(`/api/v1/bookings/${won}/cancel`).expect(200);
  });

  it('keeps the keys of different people apart', async () => {
    const one = await guest();
    const two = await guest();
    const key = 'the-same-key';
    const a = await book(one.agent, host, one.times[0]!).set('Idempotency-Key', key).expect(201);
    const b = await book(two.agent, host, one.times[1]!).set('Idempotency-Key', key).expect(201);
    expect(a.body.booking.id).not.toBe(b.body.booking.id);
    await one.agent.post(`/api/v1/bookings/${a.body.booking.id}/cancel`).expect(200);
    await two.agent.post(`/api/v1/bookings/${b.body.booking.id}/cancel`).expect(200);
  });

  it('does not remember a refusal', async () => {
    const one = await guest();
    const two = await guest();
    const taken = await book(one.agent, host, one.times[0]!).expect(201);
    const key = randomUUID();
    await book(two.agent, host, one.times[0]!).set('Idempotency-Key', key).expect(409);
    await one.agent.post(`/api/v1/bookings/${taken.body.booking.id}/cancel`).expect(200);
    const res = await book(two.agent, host, one.times[0]!).set('Idempotency-Key', key).expect(201);
    await two.agent.post(`/api/v1/bookings/${res.body.booking.id}/cancel`).expect(200);
  });

  it('forgets a key after 24 hours', async () => {
    const { agent, times } = await guest();
    const key = randomUUID();
    const first = await book(agent, host, times[2]!).set('Idempotency-Key', key).expect(201);
    ahead = DAY + 1000;
    const second = await book(agent, host, times[3]!).set('Idempotency-Key', key).expect(201);
    expect(second.body.booking.id).not.toBe(first.body.booking.id);
    ahead = 0;
  });

  it('refuses a key that cannot be one', async () => {
    const { agent, times } = await guest();
    for (const key of ['with space', 'x'.repeat(201)]) {
      await book(agent, host, times[0]!).set('Idempotency-Key', key).expect(400);
    }
  });
});

describe('the fee that was shown', () => {
  it('must still be the fee', async () => {
    const { agent, times } = await guest();
    const at = (priceInr: number) =>
      agent
        .post('/api/v1/bookings')
        .send({ serviceId: host.serviceId, startAt: times[0], priceInr });
    expect((await at(450).expect(409)).body.error.code).toBe('PRICE_CHANGED');
    await at(500).expect(201);
  });
});
