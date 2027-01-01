import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Agent } from '../booking-helpers.ts';
import { createTestContext, loggedInAdmin, signedUpAgent, type TestContext } from '../helpers.ts';

const LOG = '/api/v1/admin/audit-log';
const APPLICATION = {
  headline: 'Career coach',
  bio: 'Ten years of helping people with their careers.',
};
interface Entry {
  action: string;
  targetId: string;
  user: { id: string } | null;
}

let ctx: TestContext;
let admin: Agent;
let adminId: string;
beforeAll(async () => {
  ctx = await createTestContext();
  admin = (await loggedInAdmin(ctx)).agent;
  adminId = (await admin.get('/api/v1/auth/me').expect(200)).body.user.id;
});
afterAll(async () => {
  await ctx.cleanup();
});

const read = async (query = '') =>
  (await admin.get(`${LOG}?limit=50&${query}`).expect(200)).body as {
    entries: Entry[];
    total: number;
  };
/** The entries about one person, oldest first. */
const about = async (userId: string) =>
  (await read()).entries
    .filter((e) => e.user?.id === userId)
    .map((e) => e.action)
    .reverse();

async function applicant(email: string) {
  const { agent, user } = await signedUpAgent(ctx, email);
  const res = await agent.post('/api/v1/consultant-applications').send(APPLICATION).expect(201);
  return { userId: user.id, id: res.body.application.id as string };
}
const review = (id: string, decision: 'approve' | 'reject') =>
  admin.post(`/api/v1/admin/consultant-applications/${id}/${decision}`);
const statusOf = async (id: string) => {
  const sql = 'SELECT status FROM consultant_applications WHERE id = ?';
  return (await ctx.db.execute({ sql, args: [id] })).rows[0]?.status;
};

describe('what is noted', () => {
  it('an approval and a rejection, once, with person and request', async () => {
    const good = await applicant('good@example.com');
    const bad = await applicant('bad@example.com');
    const res = await review(good.id, 'approve').expect(204);
    await review(good.id, 'reject').expect(409);
    await review(bad.id, 'reject').expect(204);
    await review(randomUUID(), 'approve').expect(404);

    expect(await about(good.userId)).toEqual(['application.approved']);
    expect(await about(bad.userId)).toEqual(['application.rejected']);
    const { entries } = await read('action=application.approved');
    expect(entries[0]).toMatchObject({
      actor: { id: adminId },
      user: { id: good.userId, email: 'good@example.com' },
      targetId: good.id,
      requestId: res.headers['x-request-id'],
    });
  });

  it('suspending and reactivating, but not when nothing changes', async () => {
    const { user } = await signedUpAgent(ctx, 'blocked@example.com');
    const act = (what: string) => admin.post(`/api/v1/admin/users/${user.id}/${what}`).expect(204);
    await act('unsuspend');
    await act('suspend');
    await act('suspend');
    await act('unsuspend');
    expect(await about(user.id)).toEqual(['user.suspended', 'user.unsuspended']);
    await admin.post(`/api/v1/admin/users/${randomUUID()}/unsuspend`).expect(404);
    await admin.post(`/api/v1/admin/users/${adminId}/suspend`).expect(409);
    expect(await about(adminId)).toEqual([]);
  });

  it('one of two approvals that arrive together', async () => {
    const { id, userId } = await applicant('race@example.com');
    const results = await Promise.all([review(id, 'approve'), review(id, 'approve')]);
    expect(results.filter((r) => r.status === 204)).toHaveLength(1);
    expect(await about(userId)).toEqual(['application.approved']);
  });

  it('no change without its entry: both are stored, or neither', async () => {
    const { id, userId } = await applicant('atomic@example.com');
    await ctx.db.execute(`CREATE TRIGGER audit_broken BEFORE INSERT ON audit_log
                          BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    try {
      await review(id, 'approve').expect(500);
      await review(id, 'reject').expect(500);
      await admin.post(`/api/v1/admin/users/${userId}/suspend`).expect(500);
    } finally {
      await ctx.db.execute('DROP TRIGGER audit_broken');
    }
    expect(await statusOf(id)).toBe('pending');
    const sql = 'SELECT status FROM users WHERE id = ?';
    expect((await ctx.db.execute({ sql, args: [userId] })).rows[0]?.status).toBe('active');
    expect(await about(userId)).toEqual([]);
  });
});

describe('the log itself', () => {
  it('cannot be changed by the API or by SQL', async () => {
    const before = await read();
    expect(before.total).toBeGreaterThan(0);
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      await admin[method](LOG).expect(404);
      await admin[method](`${LOG}/1`).expect(404);
    }
    for (const sql of [
      "UPDATE audit_log SET action = 'x'",
      'UPDATE OR REPLACE audit_log SET id = 1',
      'DELETE FROM audit_log',
      `INSERT OR REPLACE INTO audit_log SELECT * FROM audit_log LIMIT 1`,
      `REPLACE INTO audit_log (id, created_at, actor_id, action, target_id, request_id)
       VALUES (1, 0, '${adminId}', 'x', 'x', 'x')`,
    ]) {
      await expect(ctx.db.execute(sql), sql).rejects.toThrow(/AUDIT_LOG_IS_READ_ONLY/);
    }
    expect(await read()).toEqual(before);
  });

  it('filters by action and time, and has pages', async () => {
    const all = await read();
    const onlySuspended = await read('action=user.suspended');
    expect(new Set(onlySuspended.entries.map((e) => e.action))).toEqual(
      new Set(['user.suspended']),
    );
    const now = encodeURIComponent(new Date(Date.now() + 1000).toISOString());
    expect((await read(`from=${now}`)).total).toBe(0);
    expect((await read(`to=${now}`)).total).toBe(all.total);
    const second = (await admin.get(`${LOG}?limit=1&page=2`).expect(200)).body;
    expect(second).toMatchObject({ page: 2, limit: 1, total: all.total });
    expect(second.entries).toEqual([all.entries[1]]);
    for (const bad of ['action=x', 'from=yesterday', 'limit=51']) {
      await admin.get(`${LOG}?${bad}`).expect(400);
    }
  });

  it('is for admins only', async () => {
    const { agent } = await signedUpAgent(ctx, 'curious@example.com');
    await agent.get(LOG).expect(403);
    await request(ctx.app).get(LOG).expect(401);
  });
});
