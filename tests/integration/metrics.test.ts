import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { book, freeSlots, openConsultant } from '../booking-helpers.ts';
import { FakeService } from '../fake-service/fake-service.ts';
import { createTestContext, signedUpAgent, type TestContext } from '../helpers.ts';
import { fastOutbox, settled, until } from '../outbox-helpers.ts';

const TOKEN = 'a-long-metrics-token';
const service = new FakeService();
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({ ...fastOutbox(await service.listen()), METRICS_TOKEN: TOKEN });
});
afterAll(async () => {
  await ctx.cleanup();
  await service.close();
});

const read = async () => {
  const res = await request(ctx.app)
    .get('/metrics')
    .set('Authorization', `Bearer ${TOKEN}`)
    .expect(200);
  expect(res.headers['content-type']).toMatch(/^text\/plain; version=0\.0\.4/);
  return res.text;
};
const valueOf = (text: string, name: string) =>
  Number(
    text
      .split('\n')
      .find((line) => line.startsWith(`${name} `))
      ?.split(' ')[1],
  );

describe('GET /metrics', () => {
  it('needs its token, and does not exist without one', async () => {
    await request(ctx.app).get('/metrics').expect(401);
    for (const header of [`Bearer ${TOKEN}x`, TOKEN, 'Bearer ']) {
      await request(ctx.app).get('/metrics').set('Authorization', header).expect(401);
    }
    const off = await createTestContext();
    await request(off.app).get('/metrics').set('Authorization', 'Bearer undefined').expect(404);
    await off.cleanup();
  });

  it('counts requests by route and booking conflicts by code, without personal data', async () => {
    const host = await openConsultant(ctx, 'metrics-host@example.com');
    const { agent, user } = await signedUpAgent(ctx, 'metrics-guest@example.com');
    const { agent: late } = await signedUpAgent(ctx, 'metrics-late@example.com');
    const [first] = await freeSlots(agent, host);
    const { body } = await book(agent, host, first!).expect(201);
    await book(late, host, first!).expect(409);
    await agent.post(`/api/v1/bookings/${body.booking.id}/cancel`).expect(200);
    await agent.get('/api/v1/nothing-here?email=someone@example.com').expect(404);

    const text = await read();
    const requests = 'slotsync_http_request_duration_seconds';
    expect(text).toContain(
      `${requests}_count{method="POST",route="/api/v1/bookings/:id/cancel",status="200"} 1`,
    );
    expect(text).toContain(
      `${requests}_bucket{method="POST",route="/api/v1/bookings",status="201",le="+Inf"} 1`,
    );
    expect(text).toMatch(/_count\{method="GET",route="unmatched",status="404"\} \d+/);
    expect(text).toContain('slotsync_errors_total{code="SLOT_TAKEN"} 1');
    for (const secret of [host.id, user.id, body.booking.id, '@example.com', 'nothing-here']) {
      expect(text).not.toContain(secret);
    }
    // Every line is a comment or `name{labels} number`.
    const lines = text.trimEnd().split('\n');
    expect(lines.filter((l) => !/^(# (HELP|TYPE) .+|\w+(\{.+\})? -?[\d.e+-]+)$/.test(l))).toEqual(
      [],
    );
  });

  it('shows messages that wait and messages that were given up', async () => {
    const host = await openConsultant(ctx, 'backlog-host@example.com');
    const { agent } = await signedUpAgent(ctx, 'backlog-guest@example.com');
    const [first, second] = await freeSlots(agent, host);
    await until(async () => valueOf(await read(), 'slotsync_outbox_waiting') === 0);
    service.fault = () => 503;
    await book(agent, host, first!).expect(201);
    const waiting = await read();
    expect(valueOf(waiting, 'slotsync_outbox_waiting')).toBe(4);
    expect(valueOf(waiting, 'slotsync_outbox_dead')).toBe(0);
    await until(async () => valueOf(await read(), 'slotsync_outbox_oldest_waiting_seconds') > 0.05);

    service.fault = () => 400;
    const { body } = await book(agent, host, second!).expect(201);
    await settled(ctx.db, body.booking.id);
    await until(async () => valueOf(await read(), 'slotsync_outbox_waiting') === 0);
    const given = await read();
    expect(valueOf(given, 'slotsync_outbox_dead')).toBe(8);
    expect(valueOf(given, 'slotsync_outbox_oldest_waiting_seconds')).toBe(0);
  });
});
