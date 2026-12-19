import { randomUUID } from 'node:crypto';
import type { Db } from '../../db/client.ts';
import { withTransaction } from '../../db/transaction.ts';
import type { Rule } from './slots.ts';

export function createAvailabilityRepository(db: Db) {
  return {
    async getTimezone(consultantId: string): Promise<string | null> {
      const res = await db.execute({
        sql: 'SELECT timezone FROM consultant_profiles WHERE user_id = ?',
        args: [consultantId],
      });
      const row = res.rows[0];
      return row ? String(row.timezone) : null;
    },

    async listRules(consultantId: string): Promise<Rule[]> {
      const res = await db.execute({
        sql: `SELECT weekday, start_minute, end_minute FROM availability_rules
              WHERE consultant_id = ? ORDER BY weekday, start_minute`,
        args: [consultantId],
      });
      return res.rows.map((r) => ({
        weekday: Number(r.weekday),
        startMinute: Number(r.start_minute),
        endMinute: Number(r.end_minute),
      }));
    },

    /** Replaces the whole weekly schedule atomically. */
    async replaceSchedule(consultantId: string, timezone: string, rules: Rule[]): Promise<void> {
      await withTransaction(db, async (tx) => {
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
    },
  };
}
export type AvailabilityRepository = ReturnType<typeof createAvailabilityRepository>;
