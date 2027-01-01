import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import { BookingOutbox } from '../notifications/booking-outbox.service.ts';
import { BookingKeysRepository, type BookingKey } from './booking-keys.repository.ts';

export type BookingStatus = 'confirmed' | 'cancelled';
export type BookingView = 'upcoming' | 'history';

export interface Booking {
  id: string;
  consultant: { id: string; fullName: string };
  customer: { id: string; fullName: string };
  service: { id: string; name: string; durationMinutes: number };
  startAt: number;
  endAt: number;
  status: BookingStatus;
  cancelledAt: number | null;
  /** Who cancelled: one of the two people, or the platform (an admin). */
  cancelledBy: 'customer' | 'consultant' | 'platform' | null;
  cancelReason: string | null;
  pricePaise: number;
  commissionPaise: number;
  /** What the customer wants to discuss. */
  agenda: string | null;
  /** Where the session happens, set by the consultant. */
  meetingLink: string | null;
  /** The zones in which the two people read times, if known. */
  consultantTimezone: string | null;
  customerTimezone: string | null;
  /** How often anything in the calendar file changed. */
  calendarSequence: number;
  review: { rating: number; comment: string | null; createdAt: number } | null;
}

const SELECT = `SELECT b.id, b.consultant_id, b.customer_id, b.service_id, b.start_at, b.end_at,
                       b.status, b.cancelled_at, b.cancelled_by, b.cancel_reason, b.price_paise, b.commission_paise,
                       b.calendar_sequence, b.agenda, b.meeting_link,
                       co.full_name AS consultant_name, cu.full_name AS customer_name,
                       COALESCE(cop.timezone, co.timezone) AS consultant_timezone,
                       COALESCE(cu.timezone, cup.timezone) AS customer_timezone,
                       s.name AS service_name,
                       r.rating, r.comment, r.created_at AS reviewed_at
                FROM bookings b
                JOIN users co ON co.id = b.consultant_id
                JOIN users cu ON cu.id = b.customer_id
                JOIN services s ON s.id = b.service_id
                LEFT JOIN consultant_profiles cop ON cop.user_id = b.consultant_id
                LEFT JOIN consultant_profiles cup ON cup.user_id = b.customer_id
                LEFT JOIN reviews r ON r.booking_id = b.id`;

const cancelledBy = (r: Record<string, unknown>): Booking['cancelledBy'] => {
  if (r.cancelled_by == null) return null;
  if (r.cancelled_by === r.customer_id) return 'customer';
  return r.cancelled_by === r.consultant_id ? 'consultant' : 'platform';
};

const toBooking = (r: Record<string, unknown>): Booking => ({
  id: String(r.id),
  consultant: { id: String(r.consultant_id), fullName: String(r.consultant_name) },
  customer: { id: String(r.customer_id), fullName: String(r.customer_name) },
  service: {
    id: String(r.service_id),
    name: String(r.service_name),
    // What was booked. The service may have another length by now.
    durationMinutes: (Number(r.end_at) - Number(r.start_at)) / 60_000,
  },
  startAt: Number(r.start_at),
  endAt: Number(r.end_at),
  status: r.status === 'cancelled' ? 'cancelled' : 'confirmed',
  cancelledAt: r.cancelled_at == null ? null : Number(r.cancelled_at),
  cancelledBy: cancelledBy(r),
  cancelReason: r.cancel_reason == null ? null : String(r.cancel_reason),
  pricePaise: Number(r.price_paise),
  commissionPaise: Number(r.commission_paise),
  consultantTimezone: r.consultant_timezone == null ? null : String(r.consultant_timezone),
  customerTimezone: r.customer_timezone == null ? null : String(r.customer_timezone),
  calendarSequence: Number(r.calendar_sequence),
  agenda: r.agenda == null ? null : String(r.agenda),
  meetingLink: r.meeting_link == null ? null : String(r.meeting_link),
  review:
    r.rating == null
      ? null
      : {
          rating: Number(r.rating),
          comment: r.comment == null ? null : String(r.comment),
          createdAt: Number(r.reviewed_at),
        },
});

@Injectable()
export class BookingsRepository {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly outbox: BookingOutbox,
    private readonly keys: BookingKeysRepository,
  ) {}

  /** Throws a SLOT_TAKEN error (raised by a database trigger) if the slot overlaps. */
  async insert(
    b: {
      id: string;
      consultantId: string;
      customerId: string;
      serviceId: string;
      startAt: number;
      endAt: number;
      pricePaise: number;
      commissionPaise: number;
    },
    correlationId: string,
    key?: BookingKey,
  ) {
    await this.outbox.commit(correlationId, async (tx) => {
      await tx.execute({
        sql: `INSERT INTO bookings (id, consultant_id, customer_id, service_id, start_at, end_at,
                                    status, price_paise, commission_paise, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?)`,
        args: [
          b.id,
          b.consultantId,
          b.customerId,
          b.serviceId,
          b.startAt,
          b.endAt,
          b.pricePaise,
          b.commissionPaise,
          Date.now(),
        ],
      });
      if (key) await this.keys.save(tx, b.id, key);
      return { event: 'booking.confirmed', bookingIds: [b.id] };
    });
  }

  async findById(id: string): Promise<Booking | null> {
    const res = await this.db.execute({ sql: `${SELECT} WHERE b.id = ?`, args: [id] });
    const row = res.rows[0];
    return row ? toBooking(row) : null;
  }

  /**
   * One page of the bookings where the user is the customer or the consultant.
   * upcoming: confirmed and not started, soonest first. history: the rest, latest first.
   */
  async listForUser(
    userId: string,
    q: { view?: BookingView | undefined; now: number; limit: number; offset: number },
  ): Promise<{ bookings: Booking[]; total: number }> {
    const upcoming = "(b.status = 'confirmed' AND b.start_at > ?)";
    const view = { upcoming: ` AND ${upcoming}`, history: ` AND NOT ${upcoming}` };
    const where = `WHERE (b.customer_id = ? OR b.consultant_id = ?)${q.view ? view[q.view] : ''}`;
    const args = [userId, userId, ...(q.view ? [q.now] : [])];
    const order = q.view === 'history' ? 'DESC' : 'ASC';
    const [page, count] = await Promise.all([
      this.db.execute({
        sql: `${SELECT} ${where} ORDER BY b.start_at ${order}, b.id LIMIT ? OFFSET ?`,
        args: [...args, q.limit, q.offset],
      }),
      this.db.execute({ sql: `SELECT COUNT(*) AS n FROM bookings b ${where}`, args }),
    ]);
    return { bookings: page.rows.map(toBooking), total: Number(count.rows[0]?.n ?? 0) };
  }

  /**
   * When this person cannot be booked by that customer in [fromMs, toMs): confirmed sessions on
   * either side, and times held for somebody else from the waitlist.
   * `exceptId` leaves out the booking that is being moved.
   */
  async listBusy(
    userId: string,
    customerId: string,
    {
      fromMs,
      toMs,
      exceptId = '',
    }: { fromMs: number; toMs: number; exceptId?: string | undefined },
  ) {
    const res = await this.db.execute({
      sql: `SELECT start_at, end_at FROM bookings
              WHERE (consultant_id = ? OR customer_id = ?)
                AND status = 'confirmed' AND start_at < ? AND end_at > ? AND id != ?
            UNION ALL
            SELECT start_at, end_at FROM held_slots
              WHERE consultant_id = ? AND customer_id != ? AND start_at < ? AND end_at > ?`,
      args: [userId, userId, toMs, fromMs, exceptId, userId, customerId, toMs, fromMs],
    });
    return res.rows.map((r) => ({ startAt: Number(r.start_at), endAt: Number(r.end_at) }));
  }

  /**
   * Moves a confirmed booking that has not started. True if it moved.
   * Throws SLOT_TAKEN or CUSTOMER_BUSY (raised by a database trigger) if somebody is busy then.
   */
  async reschedule(
    id: string,
    slot: { startAt: number; endAt: number },
    now: number,
    correlationId: string,
  ): Promise<boolean> {
    const { bookingIds } = await this.outbox.commit(correlationId, async (tx) => {
      const old = await tx.execute({
        sql: `SELECT start_at FROM bookings
              WHERE id = ? AND status = 'confirmed' AND start_at > ? AND start_at != ?`,
        args: [id, now, slot.startAt],
      });
      if (!old.rows[0]) return { event: 'booking.rescheduled', bookingIds: [] };
      await tx.execute({
        sql: 'UPDATE bookings SET start_at = ?, end_at = ? WHERE id = ?',
        args: [slot.startAt, slot.endAt, id],
      });
      const previousStartAt = Number(old.rows[0].start_at);
      return { event: 'booking.rescheduled', bookingIds: [id], previousStartAt };
    });
    return bookingIds.length > 0;
  }

  /** False if the session is over or cancelled by now. */
  async setDetails(
    id: string,
    change: { agenda: string | null } | { meetingLink: string | null },
    now: number,
  ): Promise<boolean> {
    const [column, value] =
      'agenda' in change ? ['agenda', change.agenda] : ['meeting_link', change.meetingLink];
    const res = await this.db.execute({
      sql: `UPDATE bookings SET ${column} = ? WHERE id = ? AND status = 'confirmed' AND end_at > ?`,
      args: [value, id, now],
    });
    return res.rowsAffected > 0;
  }

  /** Totals over confirmed bookings, in paise. */
  async totals() {
    const res = await this.db.execute(
      `SELECT COUNT(*) AS n, COALESCE(SUM(price_paise), 0) AS gross,
                COALESCE(SUM(commission_paise), 0) AS commission
         FROM bookings WHERE status = 'confirmed'`,
    );
    const r = res.rows[0];
    return { bookings: Number(r?.n), gross: Number(r?.gross), commission: Number(r?.commission) };
  }

  /** True if a confirmed booking was cancelled. */
  async cancel(id: string, byUserId: string, correlationId: string): Promise<boolean> {
    const { bookingIds } = await this.outbox.commit(correlationId, async (tx) => {
      const res = await tx.execute({
        sql: `UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?
              WHERE id = ? AND status = 'confirmed'`,
        args: [Date.now(), byUserId, id],
      });
      return { event: 'booking.cancelled', bookingIds: res.rowsAffected > 0 ? [id] : [] };
    });
    return bookingIds.length > 0;
  }
}
