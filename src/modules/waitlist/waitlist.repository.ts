import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import type { Tx } from '../../db/transaction.ts';

export type WaitlistStatus = 'waiting' | 'offered' | 'booked' | 'expired' | 'left' | 'closed';

export interface NewEntry {
  id: string;
  customerId: string;
  consultantId: string;
  serviceId: string;
  date: string;
  timezone: string;
  fromAt: number;
  toAt: number;
}

export interface WaitlistEntry extends NewEntry {
  customer: { id: string; name: string; email: string; timezone: string };
  consultantName: string;
  service: { id: string; name: string; durationMinutes: number; priceInr: number };
  status: WaitlistStatus;
  offer: { startAt: number; endAt: number; expiresAt: number } | null;
  /** How many wait for the same consultant on that day before this one. */
  ahead: number;
  createdAt: number;
}

const LIVE = "('waiting', 'offered')";

const SELECT = `SELECT e.*, cu.full_name AS customer_name, cu.email AS customer_email,
                       COALESCE(cu.timezone, cup.timezone, e.timezone) AS customer_timezone,
                       co.full_name AS consultant_name,
                       s.name AS service_name, s.duration_minutes, s.price_paise,
                       (SELECT COUNT(*) FROM waitlist_entries o
                        WHERE o.consultant_id = e.consultant_id AND o.status = 'waiting'
                          AND o.seq < e.seq AND o.from_at < e.to_at AND o.to_at > e.from_at) AS ahead
                FROM waitlist_entries e
                JOIN users cu ON cu.id = e.customer_id
                JOIN users co ON co.id = e.consultant_id
                JOIN services s ON s.id = e.service_id
                LEFT JOIN consultant_profiles cup ON cup.user_id = e.customer_id`;

const toEntry = (r: Record<string, unknown>): WaitlistEntry => ({
  id: String(r.id),
  customerId: String(r.customer_id),
  consultantId: String(r.consultant_id),
  serviceId: String(r.service_id),
  customer: {
    id: String(r.customer_id),
    name: String(r.customer_name),
    email: String(r.customer_email),
    timezone: String(r.customer_timezone),
  },
  consultantName: String(r.consultant_name),
  service: {
    id: String(r.service_id),
    name: String(r.service_name),
    durationMinutes: Number(r.duration_minutes),
    priceInr: Number(r.price_paise) / 100,
  },
  date: String(r.date),
  timezone: String(r.timezone),
  fromAt: Number(r.from_at),
  toAt: Number(r.to_at),
  status: String(r.status) as WaitlistStatus,
  offer:
    r.status === 'offered'
      ? {
          startAt: Number(r.offer_start_at),
          endAt: Number(r.offer_end_at),
          expiresAt: Number(r.offer_expires_at),
        }
      : null,
  ahead: Number(r.ahead),
  createdAt: Number(r.created_at),
});

@Injectable()
export class WaitlistRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * False if this customer has `max` live entries already: counted in the same statement, so that
   * parallel requests cannot pass the limit. Throws a UNIQUE error if they already wait for that day.
   */
  async add(e: NewEntry, now: number, max: number): Promise<boolean> {
    const res = await this.db.execute({
      sql: `INSERT INTO waitlist_entries (id, customer_id, consultant_id, service_id, date, timezone,
                                          from_at, to_at, created_at)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE (SELECT COUNT(*) FROM waitlist_entries
                   WHERE customer_id = ? AND status IN ${LIVE}) < ?`,
      args: [
        e.id,
        e.customerId,
        e.consultantId,
        e.serviceId,
        e.date,
        e.timezone,
        e.fromAt,
        e.toAt,
        now,
        e.customerId,
        max,
      ],
    });
    return res.rowsAffected > 0;
  }

  async findById(id: string): Promise<WaitlistEntry | null> {
    const res = await this.db.execute({ sql: `${SELECT} WHERE e.id = ?`, args: [id] });
    return res.rows[0] ? toEntry(res.rows[0]) : null;
  }

  /** What still matters to this customer: live entries, and why others ended until their day is over. */
  async listForCustomer(customerId: string, now: number, limit: number, offset: number) {
    const where = `WHERE e.customer_id = ? AND e.to_at > ?
                     AND e.status IN ('waiting', 'offered', 'expired', 'closed')`;
    const args = [customerId, now];
    const [page, count] = await Promise.all([
      this.db.execute({
        sql: `${SELECT} ${where}
              ORDER BY e.status != 'offered', e.from_at, e.seq LIMIT ? OFFSET ?`,
        args: [...args, limit, offset],
      }),
      this.db.execute({ sql: `SELECT COUNT(*) AS n FROM waitlist_entries e ${where}`, args }),
    ]);
    return { entries: page.rows.map(toEntry), total: Number(count.rows[0]?.n ?? 0) };
  }

  /** Returns the consultant, or null if there is no such live entry of this customer. */
  async leave(id: string, customerId: string): Promise<string | null> {
    const res = await this.db.execute({
      sql: `UPDATE waitlist_entries SET status = 'left'
            WHERE id = ? AND customer_id = ? AND status IN ${LIVE} RETURNING consultant_id`,
      args: [id, customerId],
    });
    return res.rows[0] ? String(res.rows[0].consultant_id) : null;
  }

  /** Ends offers that nobody took, and waiting for days that are over. */
  async expire(now: number) {
    const res = await this.db.execute({
      sql: `UPDATE waitlist_entries SET status = 'expired'
            WHERE (status = 'offered' AND offer_expires_at <= ?) OR (status = 'waiting' AND to_at <= ?)
            RETURNING customer_id, consultant_id`,
      args: [now, now],
    });
    return res.rows.map((r) => ({
      customerId: String(r.customer_id),
      consultantId: String(r.consultant_id),
    }));
  }

  /** The line, first come first served. `people`: only entries of or with one of them. */
  async listWaiting(people: string[] | null): Promise<WaitlistEntry[]> {
    const marks = people?.map(() => '?').join(', ');
    const res = await this.db.execute({
      sql: `${SELECT} WHERE e.status = 'waiting'
              ${people ? `AND (e.consultant_id IN (${marks}) OR e.customer_id IN (${marks}))` : ''}
            ORDER BY e.seq`,
      args: people ? [...people, ...people] : [],
    });
    return res.rows.map(toEntry);
  }

  /** False if the entry stopped waiting. Throws SLOT_TAKEN or CUSTOMER_BUSY from a trigger. */
  async offer(
    tx: Tx,
    id: string,
    offer: { startAt: number; endAt: number; expiresAt: number },
  ): Promise<boolean> {
    const res = await tx.execute({
      sql: `UPDATE waitlist_entries
            SET status = 'offered', offer_start_at = ?, offer_end_at = ?, offer_expires_at = ?
            WHERE id = ? AND status = 'waiting'`,
      args: [offer.startAt, offer.endAt, offer.expiresAt, id],
    });
    return res.rowsAffected > 0;
  }
}
