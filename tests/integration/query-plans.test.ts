import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { book, freeSlots, openConsultant, SLOT_DAY } from '../booking-helpers.ts';
import { FakeService } from '../fake-service/fake-service.ts';
import { createTestContext, signedUpAgent, type TestContext } from '../helpers.ts';
import { fastOutbox, settled, until } from '../outbox-helpers.ts';

const service = new FakeService();
let ctx: TestContext;
beforeAll(async () => {
  const env = { ...fastOutbox(await service.listen()), WAITLIST_POLL_MS: '50' };
  ctx = await createTestContext(env);
});
afterAll(async () => {
  await ctx.cleanup();
  await service.close();
});

/** Rows that are read count as quota on Turso, and these paths run every second or on every page. */
it('booking, waiting and the background jobs never read a whole table', async () => {
  const host = await openConsultant(ctx, 'plans-host@example.com');
  const { agent } = await signedUpAgent(ctx, 'plans-guest@example.com');
  const { agent: waiter } = await signedUpAgent(ctx, 'plans-waiter@example.com');
  const spy = vi.spyOn(ctx.db, 'execute');

  const ids: string[] = [];
  for (const startAt of await freeSlots(agent, host)) {
    ids.push((await book(agent, host, startAt).expect(201)).body.booking.id);
  }
  await waiter
    .post('/api/v1/waitlist')
    .send({ serviceId: host.serviceId, date: SLOT_DAY })
    .expect(201);
  await agent.post(`/api/v1/bookings/${ids[0]}/cancel`).expect(200);
  await until(
    async () => (await waiter.get('/api/v1/waitlist').expect(200)).body.entries[0]?.offer,
  );
  await agent.get('/api/v1/bookings').expect(200);

  const statements = new Set(
    spy.mock.calls.map(([s]) => (typeof s === 'string' ? s : (s as { sql: string }).sql)),
  );
  spy.mockRestore();
  await settled(ctx.db, ids[0]!);
  expect([...statements].join('\n')).toMatch(/FROM outbox o[\s\S]*FROM waitlist_entries/);

  const scans: string[] = [];
  for (const sql of statements) {
    if (!/^\s*(SELECT|UPDATE|DELETE)/.test(sql)) continue;
    const args = (sql.match(/\?/g) ?? []).map(() => 1);
    const { rows } = await ctx.db.execute({ sql: `EXPLAIN QUERY PLAN ${sql}`, args });
    const plan = rows.map((r) => String(r.detail));
    for (const step of plan) {
      const table = /^SCAN (\w+)$/.exec(step)?.[1];
      // The result of a subquery is read whole on purpose. Its own steps are in the plan too.
      const isSubquery = plan.some(
        (p) => p === `CO-ROUTINE ${table}` || p === `MATERIALIZE ${table}`,
      );
      if (table && !isSubquery) scans.push(`${step}: ${sql}`);
    }
  }
  expect(scans).toEqual([]);
});
