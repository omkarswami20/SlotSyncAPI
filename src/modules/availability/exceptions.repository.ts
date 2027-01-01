import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import { withTransaction } from '../../db/transaction.ts';
import type { DayException, TimeRange } from './slots.ts';

export interface SavedException extends DayException {
  id: string;
}

/** A confirmed session, as far as the calendar of its consultant is concerned. */
export interface PlannedSession {
  bookingId: string;
  customerName: string;
  serviceName: string;
  startAt: number;
  endAt: number;
}

@Injectable()
export class ExceptionsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Saves the hours of one date. What was saved for that date before is replaced. */
  async save(consultantId: string, date: string, hours: TimeRange[]): Promise<string> {
    const id = randomUUID();
    await withTransaction(this.db, async (tx) => {
      await tx.execute({
        sql: 'DELETE FROM availability_exceptions WHERE consultant_id = ? AND date = ?',
        args: [consultantId, date],
      });
      await tx.execute({
        sql: `INSERT INTO availability_exceptions (id, consultant_id, date, created_at)
              VALUES (?, ?, ?, ?)`,
        args: [id, consultantId, date, Date.now()],
      });
      for (const h of hours) {
        await tx.execute({
          sql: `INSERT INTO availability_exception_hours (exception_id, start_minute, end_minute)
                VALUES (?, ?, ?)`,
          args: [id, h.startMinute, h.endMinute],
        });
      }
    });
    return id;
  }

  async remove(consultantId: string, id: string): Promise<boolean> {
    const res = await this.db.execute({
      sql: 'DELETE FROM availability_exceptions WHERE id = ? AND consultant_id = ?',
      args: [id, consultantId],
    });
    return res.rowsAffected > 0;
  }

  async countFrom(consultantId: string, from: string): Promise<number> {
    const res = await this.db.execute({
      sql: `SELECT COUNT(*) AS n FROM availability_exceptions
            WHERE consultant_id = ? AND date >= ?`,
      args: [consultantId, from],
    });
    return Number(res.rows[0]?.n ?? 0);
  }

  /** In date order. The limit counts dates, not hours. */
  async listFrom(
    consultantId: string,
    from: string,
    limit: number,
    offset = 0,
  ): Promise<SavedException[]> {
    const res = await this.db.execute({
      sql: `SELECT e.id, e.date, h.start_minute, h.end_minute
            FROM (SELECT id, date FROM availability_exceptions
                  WHERE consultant_id = ? AND date >= ? ORDER BY date LIMIT ? OFFSET ?) e
            LEFT JOIN availability_exception_hours h ON h.exception_id = e.id
            ORDER BY e.date, h.start_minute`,
      args: [consultantId, from, limit, offset],
    });
    const byDate = new Map<string, SavedException>();
    for (const r of res.rows) {
      const date = String(r.date);
      const entry = byDate.get(date) ?? { id: String(r.id), date, hours: [] };
      if (r.start_minute !== null) {
        entry.hours.push({
          startMinute: Number(r.start_minute),
          endMinute: Number(r.end_minute),
        });
      }
      byDate.set(date, entry);
    }
    return [...byDate.values()];
  }

  /** Confirmed sessions this consultant gives that start in [fromMs, toMs). */
  async listSessions(consultantId: string, fromMs: number, toMs: number) {
    const res = await this.db.execute({
      sql: `SELECT b.id, b.start_at, b.end_at, u.full_name, s.name FROM bookings b
            JOIN users u ON u.id = b.customer_id
            JOIN services s ON s.id = b.service_id
            WHERE b.consultant_id = ? AND b.status = 'confirmed'
              AND b.start_at >= ? AND b.start_at < ?
            ORDER BY b.start_at`,
      args: [consultantId, fromMs, toMs],
    });
    return res.rows.map((r): PlannedSession => ({
      bookingId: String(r.id),
      customerName: String(r.full_name),
      serviceName: String(r.name),
      startAt: Number(r.start_at),
      endAt: Number(r.end_at),
    }));
  }
}
