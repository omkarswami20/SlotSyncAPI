import type { Db } from '../../db/client.ts';

export interface Offering {
  id: string;
  consultantId: string;
  name: string;
  durationMinutes: number;
  priceInr: number;
  active: boolean;
}

const toOffering = (r: Record<string, unknown>): Offering => ({
  id: String(r.id),
  consultantId: String(r.consultant_id),
  name: String(r.name),
  durationMinutes: Number(r.duration_minutes),
  priceInr: Number(r.price_paise) / 100,
  active: Number(r.active) === 1,
});

export function createServiceRepository(db: Db) {
  return {
    async create(o: {
      id: string;
      consultantId: string;
      name: string;
      durationMinutes: number;
      priceInr: number;
    }) {
      await db.execute({
        sql: `INSERT INTO services (id, consultant_id, name, duration_minutes, price_paise, active,
                                    created_at)
              VALUES (?, ?, ?, ?, ?, 1, ?)`,
        args: [o.id, o.consultantId, o.name, o.durationMinutes, o.priceInr * 100, Date.now()],
      });
    },

    async findById(id: string): Promise<Offering | null> {
      const res = await db.execute({ sql: 'SELECT * FROM services WHERE id = ?', args: [id] });
      const row = res.rows[0];
      return row ? toOffering(row) : null;
    },

    async listForConsultant(consultantId: string, activeOnly: boolean): Promise<Offering[]> {
      const res = await db.execute({
        sql: `SELECT * FROM services WHERE consultant_id = ? ${activeOnly ? 'AND active = 1' : ''}
              ORDER BY created_at`,
        args: [consultantId],
      });
      return res.rows.map(toOffering);
    },

    async countActive(consultantId: string): Promise<number> {
      const res = await db.execute({
        sql: 'SELECT COUNT(*) AS n FROM services WHERE consultant_id = ? AND active = 1',
        args: [consultantId],
      });
      return Number(res.rows[0]?.n ?? 0);
    },

    async deactivate(id: string, consultantId: string): Promise<boolean> {
      const res = await db.execute({
        sql: 'UPDATE services SET active = 0 WHERE id = ? AND consultant_id = ? AND active = 1',
        args: [id, consultantId],
      });
      return res.rowsAffected > 0;
    },

    /** Active consultants that offer at least one active service, with those services. */
    async catalog(): Promise<{ id: string; fullName: string; services: Offering[] }[]> {
      const res = await db.execute(
        `SELECT s.*, u.full_name FROM services s
         JOIN users u ON u.id = s.consultant_id AND u.status = 'active'
         JOIN user_roles r ON r.user_id = u.id AND r.role = 'consultant'
         WHERE s.active = 1 ORDER BY u.full_name, s.created_at`,
      );
      const byConsultant = new Map<
        string,
        { id: string; fullName: string; services: Offering[] }
      >();
      for (const row of res.rows) {
        const o = toOffering(row);
        const entry = byConsultant.get(o.consultantId) ?? {
          id: o.consultantId,
          fullName: String(row.full_name),
          services: [],
        };
        entry.services.push(o);
        byConsultant.set(o.consultantId, entry);
      }
      return [...byConsultant.values()];
    },
  };
}
export type ServiceRepository = ReturnType<typeof createServiceRepository>;
