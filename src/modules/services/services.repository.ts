import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';

export interface Offering {
  id: string;
  consultantId: string;
  name: string;
  durationMinutes: number;
  priceInr: number;
  active: boolean;
}

/** What a customer sees of a consultant. Headline and bio come from the approved application. */
export interface CatalogConsultant {
  id: string;
  fullName: string;
  headline: string | null;
  bio: string | null;
  services: Offering[];
}

const toOffering = (r: Record<string, unknown>): Offering => ({
  id: String(r.id),
  consultantId: String(r.consultant_id),
  name: String(r.name),
  durationMinutes: Number(r.duration_minutes),
  priceInr: Number(r.price_paise) / 100,
  active: Number(r.active) === 1,
});

@Injectable()
export class ServicesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(o: {
    id: string;
    consultantId: string;
    name: string;
    durationMinutes: number;
    priceInr: number;
  }) {
    await this.db.execute({
      sql: `INSERT INTO services (id, consultant_id, name, duration_minutes, price_paise, active,
                                    created_at)
              VALUES (?, ?, ?, ?, ?, 1, ?)`,
      args: [o.id, o.consultantId, o.name, o.durationMinutes, o.priceInr * 100, Date.now()],
    });
  }

  async findById(id: string): Promise<Offering | null> {
    const res = await this.db.execute({ sql: 'SELECT * FROM services WHERE id = ?', args: [id] });
    const row = res.rows[0];
    return row ? toOffering(row) : null;
  }

  async listForConsultant(consultantId: string): Promise<Offering[]> {
    const res = await this.db.execute({
      sql: `SELECT * FROM services WHERE consultant_id = ?
              ORDER BY created_at`,
      args: [consultantId],
    });
    return res.rows.map(toOffering);
  }

  async countActive(consultantId: string): Promise<number> {
    const res = await this.db.execute({
      sql: 'SELECT COUNT(*) AS n FROM services WHERE consultant_id = ? AND active = 1',
      args: [consultantId],
    });
    return Number(res.rows[0]?.n ?? 0);
  }

  async deactivate(id: string, consultantId: string): Promise<boolean> {
    const res = await this.db.execute({
      sql: 'UPDATE services SET active = 0 WHERE id = ? AND consultant_id = ? AND active = 1',
      args: [id, consultantId],
    });
    return res.rowsAffected > 0;
  }

  /** Active consultants that offer at least one active service, with those services. */
  async catalog(): Promise<CatalogConsultant[]> {
    const res = await this.db.execute(
      `SELECT s.*, u.full_name, a.headline, a.bio FROM services s
         JOIN users u ON u.id = s.consultant_id AND u.status = 'active'
         JOIN user_roles r ON r.user_id = u.id AND r.role = 'consultant'
         LEFT JOIN consultant_applications a ON a.id = (
           SELECT id FROM consultant_applications
           WHERE user_id = u.id AND status = 'approved' ORDER BY reviewed_at DESC LIMIT 1)
         WHERE s.active = 1 ORDER BY u.full_name, s.created_at`,
    );
    const byConsultant = new Map<string, CatalogConsultant>();
    for (const row of res.rows) {
      const o = toOffering(row);
      const entry = byConsultant.get(o.consultantId) ?? {
        id: o.consultantId,
        fullName: String(row.full_name),
        headline: row.headline == null ? null : String(row.headline),
        bio: row.bio == null ? null : String(row.bio),
        services: [],
      };
      entry.services.push(o);
      byConsultant.set(o.consultantId, entry);
    }
    return [...byConsultant.values()];
  }
}
