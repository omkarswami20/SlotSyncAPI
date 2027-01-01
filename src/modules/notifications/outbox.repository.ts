import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import type { Tx } from '../../db/transaction.ts';
import type { BookingDetails, OutboxMessage } from './booking-messages.ts';

export interface OutboxRow extends OutboxMessage {
  seq: number;
  bookingId: string;
  idempotencyKey: string;
  correlationId: string;
  attempts: number;
}

const toRow = (r: Record<string, unknown>): OutboxRow => ({
  seq: Number(r.seq),
  bookingId: String(r.booking_id),
  kind: r.kind === 'send' ? 'send' : 'cancel_reminders',
  payload: JSON.parse(String(r.payload)) as Record<string, unknown>,
  idempotencyKey: String(r.idempotency_key),
  correlationId: String(r.correlation_id),
  attempts: Number(r.attempts),
  expiresAt: r.expires_at == null ? null : Number(r.expires_at),
});

@Injectable()
export class OutboxRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Reads inside the transaction, so the messages describe the booking as it was just saved. */
  async loadBookings(tx: Tx, ids: string[]): Promise<BookingDetails[]> {
    const res = await tx.execute({
      sql: `SELECT b.id, b.start_at, b.cancel_reason, s.name AS service_name,
                   COALESCE(p.timezone, 'UTC') AS timezone,
                   cu.id AS customer_id, cu.full_name AS customer_name, cu.email AS customer_email,
                   co.id AS consultant_id, co.full_name AS consultant_name,
                   co.email AS consultant_email
            FROM bookings b
            JOIN services s ON s.id = b.service_id
            JOIN users cu ON cu.id = b.customer_id
            JOIN users co ON co.id = b.consultant_id
            LEFT JOIN consultant_profiles p ON p.user_id = b.consultant_id
            WHERE b.id IN (${ids.map(() => '?').join(', ')})`,
      args: ids,
    });
    return res.rows.map((r) => ({
      id: String(r.id),
      customer: {
        id: String(r.customer_id),
        name: String(r.customer_name),
        email: String(r.customer_email),
      },
      consultant: {
        id: String(r.consultant_id),
        name: String(r.consultant_name),
        email: String(r.consultant_email),
      },
      serviceName: String(r.service_name),
      startAt: Number(r.start_at),
      timezone: String(r.timezone),
      cancelReason: r.cancel_reason == null ? null : String(r.cancel_reason),
    }));
  }

  /** The idempotency key is chosen here, once, so a retry can never create a second message. */
  async insert(
    tx: Tx,
    messages: (OutboxMessage & { bookingId: string })[],
    correlationId: string,
    now: number,
  ): Promise<void> {
    await tx.batch(
      messages.map((m) => ({
        sql: `INSERT INTO outbox (booking_id, kind, payload, idempotency_key, correlation_id,
                                  next_attempt_at, expires_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          m.bookingId,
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
   * Rows to deliver now: only the oldest pending row of each booking, and only when it is due.
   * A later row waits for the one before it. Dead rows are not pending, so they block nothing.
   */
  async listDue(now: number, limit: number): Promise<OutboxRow[]> {
    const res = await this.db.execute({
      sql: `SELECT * FROM outbox o
            WHERE status = 'pending' AND next_attempt_at <= ?
              AND NOT EXISTS (SELECT 1 FROM outbox earlier
                              WHERE earlier.booking_id = o.booking_id
                                AND earlier.status = 'pending' AND earlier.seq < o.seq)
            ORDER BY seq LIMIT ?`,
      args: [now, limit],
    });
    return res.rows.map(toRow);
  }

  async markDelivered(seq: number): Promise<void> {
    await this.db.execute({
      sql: `UPDATE outbox SET status = 'delivered', attempts = attempts + 1, last_error = NULL
            WHERE seq = ?`,
      args: [seq],
    });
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
