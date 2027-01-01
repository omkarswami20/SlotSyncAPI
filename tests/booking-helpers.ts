import { addDays, formatLocalDate } from '../src/common/time.ts';
import { approvedConsultant, type signedUpAgent, type TestContext } from './helpers.ts';

export type Agent = Awaited<ReturnType<typeof signedUpAgent>>['agent'];

const now = new Date();
const today = { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, day: now.getUTCDate() };
/** Far enough away that no test depends on the time of day. */
export const SLOT_DAY = formatLocalDate(addDays(today, 2));
export const DAY_QUERY = `from=${SLOT_DAY}&to=${SLOT_DAY}`;

/** A consultant open 09:00-13:00 every day with one 60 minute service. */
export async function openConsultant(ctx: TestContext, email: string, timezone = 'UTC') {
  const consultant = await approvedConsultant(ctx, email);
  const rules = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '09:00', end: '13:00' }));
  await consultant.agent.put('/api/v1/availability/mine').send({ timezone, rules }).expect(200);
  const res = await consultant.agent
    .post('/api/v1/services')
    .send({ name: 'Career call', durationMinutes: 60, priceInr: 500 })
    .expect(201);
  return { ...consultant, serviceId: res.body.service.id as string };
}
export type Consultant = Awaited<ReturnType<typeof openConsultant>>;

/** The free start times two days from now. */
export async function freeSlots(agent: Agent, c: Consultant): Promise<string[]> {
  const res = await agent
    .get(`/api/v1/bookings/slots?consultantId=${c.id}&serviceId=${c.serviceId}&${DAY_QUERY}`)
    .expect(200);
  return (res.body.slots as { startAt: string }[]).map((s) => s.startAt);
}

export const book = (agent: Agent, c: Consultant, startAt: string) =>
  agent.post('/api/v1/bookings').send({ serviceId: c.serviceId, startAt });

export const reschedule = (agent: Agent, bookingId: string, startAt: string) =>
  agent.post(`/api/v1/bookings/${bookingId}/reschedule`).send({ startAt });
