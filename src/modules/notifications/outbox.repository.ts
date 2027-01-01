import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { DB, type Db } from '../../db/client.ts';
import type { Tx } from '../../db/transaction.ts';
import type { BookingDetails, OutboxMessage, Person } from './booking-messages.ts';

export interface OutboxRow extends OutboxMessage {
  seq: number;
  idempotencyKey: string;
  correlationId: string;
  attempts: number;
}

const toRow = (r: Record<string, unknown>): OutboxRow => ({
  seq: Number(r.seq),
  kind: r.kind === 'send' ? 'send' : 'cancel_reminders',
  payload: JSON.parse(String(r.payload)) as OutboxMessage['payload'],
  idempotencyKey: String(r.idempotency_key),
  correlationId: String(r.correlation_id),
  attempts: Number(r.attempts),
  expiresAt: r.expires_at == null ? null : Number(r.expires_at),
});

/** What the log says about a message: ids, never a text or an address. */
export const idsOf = ({ kind, payload }: OutboxMessage) => ({
  [payload.type === 'waitlist.offer' ? 'waitlistId' : 'bookingId']: payload.referenceId,
  kind,
  type: payload.type,
});

type Side = 'customer' | 'consultant';

const personColumns = (side: Side, table: string) =>
  ['id', 'full_name', 'email', 'status'].map((c) => `${table}.${c} AS ${side}_${c}`).join(', ');

const toPerson = (r: Record<string, unknown>, side: Side): Person => ({
  id: String(r[`${side}_id`]),
  name: String(r[`${side}_full_name`]),
  email: String(r[`${side}_email`]),
  timezone: String(r[`${side}_timezone`]),
  suspended: r[`${side}_status`] === 'suspended',
});

@Injectable()
export class OutboxRepository {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** Reads inside the transaction, so the messages describe the booking as it was just saved. */
  async loadBookings(tx: Tx, ids: string[]): Promise<BookingDetails[]> {
    const res = await tx.execute({
      sql: `SELECT b.id, b.start_at, b.cancelled_by, b.cancel_reason, s.name AS service_name,
                   ${personColumns('customer', 'cu')}, ${personColumns('consultant', 'co')},
                   COALESCE(cu.timezone, cup.timezone, cop.timezone, 'UTC') AS customer_timezone,
                   COALESCE(cop.timezone, co.timezone, 'UTC') AS consultant_timezone
            FROM bookings b
            JOIN services s ON s.id = b.service_id
            JOIN users cu ON cu.id = b.customer_id
            JOIN users co ON co.id = b.consultant_id
            LEFT JOIN consultant_profiles cup ON cup.user_id = b.customer_id
            LEFT JOIN consultant_profiles cop ON cop.user_id = b.consultant_id
            WHERE b.id IN (${ids.map(() => '?').join(', ')})`,
      args: ids,
    });
    return res.rows.map((r) => ({
      id: String(r.id),
      customer: toPerson(r, 'customer'),
      consultant: toPerson(r, 'consultant'),
      serviceName: String(r.service_name),
      startAt: Number(r.start_at),
      cancelledBy: r.cancelled_by == null ? null : String(r.cancelled_by),
      cancelReason: r.cancel_reason == null ? null : String(r.cancel_reason),
    }));
  }

  /** The idempotency key is chosen here, once, so a retry can never create a second message. */
  async insert(tx: Tx, messages: OutboxMessage[], correlationId: string): Promise<void> {
    const now = this.now();
    await tx.batch(
      messages.map((m) => ({
        sql: `INSERT INTO outbox (reference_id, kind, payload, idempotency_key, correlation_id,
                                  next_attempt_at, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          m.payload.referenceId,
          m.kind,
          JSON.stringify(m.payload),
          randomUUID(),
          correlationId,
          now,
          m.expiresAt,
          now,
        ],
      })),
    );
  }

  /**
   * Rows to deliver now: only the oldest pending row of each booking or waitlist entry, and only when it is due.
   * A later row waits for the one before it. Dead rows are not pending, so they block nothing.
   * The index is named because of ORDER BY: SQLite would read the whole table, every second.
   */
  async listDue(now: number, limit: number): Promise<OutboxRow[]> {
    const res = await this.db.execute({
      sql: `SELECT * FROM outbox o INDEXED BY idx_outbox_pending
            WHERE status = 'pending' AND next_attempt_at <= ?
              AND NOT EXISTS (SELECT 1 FROM outbox earlier
                              WHERE earlier.reference_id = o.reference_id
                                AND earlier.status = 'pending' AND earlier.seq < o.seq)
            ORDER BY seq LIMIT ?`,
      args: [now, limit],
    });
    return res.rows.map(toRow);
  }

  async markDelivered(seq: number): Promise<void> {
    await this.db.execute({
      sql: `UPDATE outbox SET status = 'delivered', attempts = attempts + 1, last_error = NULL,
                              delivered_at = ?
            WHERE seq = ?`,
      args: [this.now(), seq],
    });
  }

  async summary(): Promise<{ waiting: number; oldestWaitingAt: number | null; dead: number }> {
    const res = await this.db.execute(
      `SELECT (SELECT COUNT(*) FROM outbox WHERE status = 'pending') AS waiting,
              (SELECT MIN(created_at) FROM outbox WHERE status = 'pending') AS oldest,
              (SELECT COUNT(*) FROM outbox WHERE status = 'dead') AS dead`,
    );
    const r = res.rows[0]!;
    return {
      waiting: Number(r.waiting),
      oldestWaitingAt: r.oldest === null ? null : Number(r.oldest),
      dead: Number(r.dead),
    };
  }

  async deleteDelivered(before: number): Promise<number> {
    const res = await this.db.execute({
      sql: "DELETE FROM outbox WHERE status = 'delivered' AND delivered_at < ?",
      args: [before],
    });
    return res.rowsAffected;
  }

  async markForRetry(seq: number, nextAttemptAt: number, error: string): Promise<void> {
    await this.db.execute({
      sql: `UPDATE outbox SET attempts = attempts + 1, next_attempt_at = ?, last_error = ?
            WHERE seq = ?`,
      args: [nextAttemptAt, error, seq],
    });
  }

  async markDead(seq: number, error: string): Promise<void> {
    await this.db.execute({
      sql: `UPDATE outbox SET status = 'dead', attempts = attempts + 1, last_error = ?
            WHERE seq = ?`,
      args: [error, seq],
    });
  }
}
