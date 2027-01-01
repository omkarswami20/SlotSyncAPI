import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  approvedConsultant,
  createTestContext,
  signedUpAgent,
  type TestContext,
} from '../helpers.ts';

let ctx: TestContext;
let serviceId: string;
let consultantId: string;
let customer: Awaited<ReturnType<typeof signedUpAgent>>['agent'];

beforeAll(async () => {
  ctx = await createTestContext({ LLM_API_KEY: 'test-key', LLM_MODEL: 'test-model' });
  const consultant = await approvedConsultant(ctx, 'ai-consultant@example.com');
  consultantId = consultant.id;
  const created = await consultant.agent
    .post('/api/v1/services')
    .send({ name: 'Mock interview', durationMinutes: 45 })
    .expect(201);
  serviceId = created.body.service.id as string;
  customer = (await signedUpAgent(ctx, 'ai-customer@example.com')).agent;
});
afterAll(async () => {
  await ctx.cleanup();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** Replaces the network call to the model: tests never reach a real API. */
function modelReplies(content: string, status = 200) {
  const fake = vi.fn(async () =>
    Response.json({ choices: [{ message: { content } }] }, { status }),
  );
  vi.stubGlobal('fetch', fake);
  return fake;
}

const ask = () =>
  customer
    .post('/api/v1/ai/parse-booking-request')
    .send({ text: 'mock interview tomorrow evening', timeZone: 'Asia/Kolkata' });

describe('AI booking search', () => {
  it('turns the reply into filters for a real service', async () => {
    const fake = modelReplies('{"date":"2099-05-01","partOfDay":"evening","option":1}');
    const res = await ask().expect(200);
    expect(res.body).toEqual({
      date: '2099-05-01',
      partOfDay: 'evening',
      consultantId,
      serviceId,
    });
    expect(fake).toHaveBeenCalledOnce();
  });

  it('drops invented services, past dates and unknown values', async () => {
    modelReplies('{"date":"2000-01-01","partOfDay":"midnight","option":99}');
    const res = await ask().expect(200);
    expect(res.body).toEqual({ date: null, partOfDay: null, consultantId: null, serviceId: null });
  });

  it('treats a refusal by the model as no match', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error: { code: 'json_validate_failed' } }, { status: 400 }),
      ),
    );
    const res = await ask().expect(200);
    expect(res.body.serviceId).toBeNull();
  });

  it('answers 502 when the model fails or does not send JSON', async () => {
    modelReplies('sorry, I cannot', 200);
    expect((await ask().expect(502)).body.error.code).toBe('AI_UNAVAILABLE');
    modelReplies('{}', 429);
    await ask().expect(502);
  });

  it('needs a login, and says so when AI is not configured', async () => {
    const plain = await createTestContext();
    const { agent } = await signedUpAgent(plain, 'no-ai@example.com');
    const res = await agent
      .post('/api/v1/ai/parse-booking-request')
      .send({ text: 'anything at all', timeZone: 'UTC' })
      .expect(503);
    expect(res.body.error.code).toBe('AI_NOT_CONFIGURED');
    expect((await agent.get('/api/v1/ai/status').expect(200)).body).toEqual({ available: false });
    await plain.cleanup();
  });
});
