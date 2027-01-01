import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import { withTransaction } from '../../db/transaction.ts';
import type { BookingRules } from './availability.schemas.ts';
import type { Rule } from './slots.ts';

@Injectable()
export class AvailabilityRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async getTimezone(consultantId: string): Promise<string | null> {
    const res = await this.db.execute({
      sql: 'SELECT timezone FROM consultant_profiles WHERE user_id = ?',
      args: [consultantId],
    });
    const timezone = res.rows[0]?.timezone;
    return timezone == null ? null : String(timezone);
  }

  async getBookingRules(consultantId: string): Promise<BookingRules> {
    const res = await this.db.execute({
      sql: `SELECT buffer_minutes, min_notice_minutes FROM consultant_profiles WHERE user_id = ?`,
      args: [consultantId],
    });
    const row = res.rows[0];
    return {
      bufferMinutes: Number(row?.buffer_minutes ?? 0),
      minNoticeMinutes: Number(row?.min_notice_minutes ?? 0),
    };
  }

  async saveBookingRules(consultantId: string, rules: BookingRules): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO consultant_profiles (user_id, buffer_minutes, min_notice_minutes, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET buffer_minutes = excluded.buffer_minutes,
                                               min_notice_minutes = excluded.min_notice_minutes,
                                               updated_at = excluded.updated_at`,
      args: [consultantId, rules.bufferMinutes, rules.minNoticeMinutes, Date.now()],
    });
  }

  async listRules(consultantId: string): Promise<Rule[]> {
    const res = await this.db.execute({
      sql: `SELECT weekday, start_minute, end_minute FROM availability_rules
              WHERE consultant_id = ? ORDER BY weekday, start_minute`,
      args: [consultantId],
    });
    return res.rows.map((r) => ({
      weekday: Number(r.weekday),
      startMinute: Number(r.start_minute),
      endMinute: Number(r.end_minute),
    }));
  }

  /** Replaces the whole weekly schedule atomically. */
  async replaceSchedule(consultantId: string, timezone: string, rules: Rule[]): Promise<void> {
    await withTransaction(this.db, async (tx) => {
      await tx.execute({
        sql: `INSERT INTO consultant_profiles (user_id, timezone, updated_at) VALUES (?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET timezone = excluded.timezone,
                                                   updated_at = excluded.updated_at`,
        args: [consultantId, timezone, Date.now()],
      });
      await tx.execute({
        sql: 'DELETE FROM availability_rules WHERE consultant_id = ?',
        args: [consultantId],
      });
      for (const r of rules) {
        await tx.execute({
          sql: `INSERT INTO availability_rules (id, consultant_id, weekday, start_minute, end_minute)
                  VALUES (?, ?, ?, ?, ?)`,
          args: [randomUUID(), consultantId, r.weekday, r.startMinute, r.endMinute],
        });
      }
    });
  }
}
