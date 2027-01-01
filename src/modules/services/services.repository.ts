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

/** What a customer sees of a consultant. */
export interface CatalogConsultant {
  id: string;
  fullName: string;
  headline: string | null;
  bio: string | null;
  rating: { average: number | null; count: number };
  services: Offering[];
}

export const toOffering = (r: Record<string, unknown>): Offering => ({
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

  /** Changes the given fields of an active service. Null if this consultant has no such service. */
  async update(
    id: string,
    consultantId: string,
    o: {
      name?: string | undefined;
      durationMinutes?: number | undefined;
      priceInr?: number | undefined;
    },
  ): Promise<Offering | null> {
    const res = await this.db.execute({
      sql: `UPDATE services SET name = COALESCE(?, name),
                                duration_minutes = COALESCE(?, duration_minutes),
                                price_paise = COALESCE(?, price_paise)
            WHERE id = ? AND consultant_id = ? AND active = 1 RETURNING *`,
      args: [
        o.name ?? null,
        o.durationMinutes ?? null,
        o.priceInr === undefined ? null : o.priceInr * 100,
        id,
        consultantId,
      ],
    });
    return res.rows[0] ? toOffering(res.rows[0]) : null;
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
      `SELECT s.*, c.full_name, c.headline, c.bio, c.rating_average, c.rating_count
         FROM services s
         JOIN listed_consultants c ON c.id = s.consultant_id
         WHERE s.active = 1 ORDER BY c.full_name, s.created_at`,
    );
    const byConsultant = new Map<string, CatalogConsultant>();
    for (const row of res.rows) {
      const o = toOffering(row);
      const entry = byConsultant.get(o.consultantId) ?? {
        id: o.consultantId,
        fullName: String(row.full_name),
        headline: row.headline == null ? null : String(row.headline),
        bio: row.bio == null ? null : String(row.bio),
        rating: {
          average: row.rating_average == null ? null : Number(row.rating_average),
          count: Number(row.rating_count),
        },
        services: [],
      };
      entry.services.push(o);
      byConsultant.set(o.consultantId, entry);
    }
    return [...byConsultant.values()];
  }
}
