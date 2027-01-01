import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import type { PaidSession } from './summary.ts';

@Injectable()
export class EarningsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Confirmed sessions of a consultant that start in [fromMs, toMs), oldest first. */
  async listSessions(consultantId: string, fromMs: number, toMs: number): Promise<PaidSession[]> {
    const res = await this.db.execute({
      sql: `SELECT b.start_at, b.end_at, b.service_id, b.price_paise, b.commission_paise,
                   s.name AS service_name, u.full_name AS customer_name
            FROM bookings b
            JOIN services s ON s.id = b.service_id
            JOIN users u ON u.id = b.customer_id
            WHERE b.consultant_id = ? AND b.status = 'confirmed'
              AND b.start_at >= ? AND b.start_at < ?
            ORDER BY b.start_at`,
      args: [consultantId, fromMs, toMs],
    });
    return res.rows.map((r) => ({
      startAt: Number(r.start_at),
      endAt: Number(r.end_at),
      service: { id: String(r.service_id), name: String(r.service_name) },
      customerName: String(r.customer_name),
      pricePaise: Number(r.price_paise),
      commissionPaise: Number(r.commission_paise),
    }));
  }

  /** The start of the first and the last confirmed session, or null without any. */
  async findBounds(consultantId: string): Promise<{ first: number; last: number } | null> {
    const res = await this.db.execute({
      sql: `SELECT MIN(start_at) AS first, MAX(start_at) AS last FROM bookings
            WHERE consultant_id = ? AND status = 'confirmed'`,
      args: [consultantId],
    });
    const row = res.rows[0];
    return row?.first == null ? null : { first: Number(row.first), last: Number(row.last) };
  }
}
