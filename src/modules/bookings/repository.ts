import type { Db } from '../../db/client.ts';

export type BookingStatus = 'confirmed' | 'cancelled';

export interface Booking {
  id: string;
  consultant: { id: string; fullName: string };
  customer: { id: string; fullName: string };
  service: { id: string; name: string; durationMinutes: number };
  startAt: number;
  endAt: number;
  status: BookingStatus;
  cancelledAt: number | null;
  pricePaise: number;
  commissionPaise: number;
}

const SELECT = `SELECT b.id, b.consultant_id, b.customer_id, b.service_id, b.start_at, b.end_at,
                       b.status, b.cancelled_at, b.price_paise, b.commission_paise,
                       co.full_name AS consultant_name, cu.full_name AS customer_name,
                       s.name AS service_name, s.duration_minutes
                FROM bookings b
                JOIN users co ON co.id = b.consultant_id
                JOIN users cu ON cu.id = b.customer_id
                JOIN services s ON s.id = b.service_id`;

const toBooking = (r: Record<string, unknown>): Booking => ({
  id: String(r.id),
  consultant: { id: String(r.consultant_id), fullName: String(r.consultant_name) },
  customer: { id: String(r.customer_id), fullName: String(r.customer_name) },
  service: {
    id: String(r.service_id),
    name: String(r.service_name),
    durationMinutes: Number(r.duration_minutes),
  },
  startAt: Number(r.start_at),
  endAt: Number(r.end_at),
  status: r.status === 'cancelled' ? 'cancelled' : 'confirmed',
  cancelledAt: r.cancelled_at == null ? null : Number(r.cancelled_at),
  pricePaise: Number(r.price_paise),
  commissionPaise: Number(r.commission_paise),
});

export function createBookingRepository(db: Db) {
  return {
    /** Throws a SLOT_TAKEN error (raised by a database trigger) if the slot overlaps. */
    async insert(b: {
      id: string;
      consultantId: string;
      customerId: string;
      serviceId: string;
      startAt: number;
      endAt: number;
      pricePaise: number;
      commissionPaise: number;
    }) {
      await db.execute({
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
    },

    async findById(id: string): Promise<Booking | null> {
      const res = await db.execute({ sql: `${SELECT} WHERE b.id = ?`, args: [id] });
      const row = res.rows[0];
      return row ? toBooking(row) : null;
    },

    /** Bookings where the user is the customer or the consultant, soonest first. */
    async listForUser(userId: string): Promise<Booking[]> {
      const res = await db.execute({
        sql: `${SELECT} WHERE b.customer_id = ? OR b.consultant_id = ? ORDER BY b.start_at`,
        args: [userId, userId],
      });
      return res.rows.map(toBooking);
    },

    /** Confirmed time ranges of a consultant that overlap [fromMs, toMs). */
    async listBusy(consultantId: string, fromMs: number, toMs: number) {
      const res = await db.execute({
        sql: `SELECT start_at, end_at FROM bookings
              WHERE consultant_id = ? AND status = 'confirmed' AND start_at < ? AND end_at > ?`,
        args: [consultantId, toMs, fromMs],
      });
      return res.rows.map((r) => ({ startAt: Number(r.start_at), endAt: Number(r.end_at) }));
    },

    /** Totals over confirmed bookings, in paise. */
    async totals() {
      const res = await db.execute(
        `SELECT COUNT(*) AS n, COALESCE(SUM(price_paise), 0) AS gross,
                COALESCE(SUM(commission_paise), 0) AS commission
         FROM bookings WHERE status = 'confirmed'`,
      );
      const r = res.rows[0];
      return { bookings: Number(r?.n), gross: Number(r?.gross), commission: Number(r?.commission) };
    },

    /** True if a confirmed booking was cancelled. */
    async cancel(id: string, byUserId: string): Promise<boolean> {
      const res = await db.execute({
        sql: `UPDATE bookings SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?
              WHERE id = ? AND status = 'confirmed'`,
        args: [Date.now(), byUserId, id],
      });
      return res.rowsAffected > 0;
    },
  };
}
export type BookingRepository = ReturnType<typeof createBookingRepository>;
