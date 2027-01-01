import type { Db } from '../src/db/client.ts';
import { FAKE_KEY } from './fake-service/fake-service.ts';

/** Settings for an app that talks to a fake service, with short waits. */
export const fastOutbox = (url: string) => ({
  NOTIFICATIONS_URL: url,
  NOTIFICATIONS_API_KEY: FAKE_KEY,
  OUTBOX_POLL_MS: '20',
  OUTBOX_RETRY_BASE_MS: '20',
});

/** Repeats `check` until it returns something. */
export async function until<T>(check: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 400; i++) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Waited too long');
}

/** The outbox rows of a booking in order. */
export async function outboxOf(db: Db, bookingId: string) {
  const res = await db.execute({
    sql: 'SELECT * FROM outbox WHERE reference_id = ? ORDER BY seq',
    args: [bookingId],
  });
  return res.rows.map((r) => ({
    status: String(r.status),
    attempts: Number(r.attempts),
    lastError: r.last_error,
    correlationId: String(r.correlation_id),
    type: r.kind === 'send' ? String(JSON.parse(String(r.payload)).type) : 'cancel_reminders',
  }));
}

/** Waits until no row of the booking is pending, and returns the rows. */
export const settled = (db: Db, bookingId: string) =>
  until(async () => {
    const rows = await outboxOf(db, bookingId);
    return rows.length > 0 && rows.every((r) => r.status !== 'pending') && rows;
  });
