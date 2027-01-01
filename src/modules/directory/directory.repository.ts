import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';

export interface ListedConsultant {
  id: string;
  fullName: string;
  headline: string | null;
  bio: string | null;
  /** The average is null before the first review. */
  rating: { average: number | null; count: number };
}

const text = (value: unknown) => (value == null ? null : String(value));

export const toListed = (r: Record<string, unknown>): ListedConsultant => ({
  id: String(r.id),
  fullName: String(r.full_name),
  headline: text(r.headline),
  bio: text(r.bio),
  rating: {
    average: r.rating_average == null ? null : Number(r.rating_average),
    count: Number(r.rating_count),
  },
});

@Injectable()
export class DirectoryRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Null for anybody customers may not see: suspended, not a consultant, or nothing to book. */
  async findListed(id: string): Promise<ListedConsultant | null> {
    const res = await this.db.execute({
      sql: 'SELECT * FROM listed_consultants WHERE id = ?',
      args: [id],
    });
    const row = res.rows[0];
    return row ? toListed(row) : null;
  }

  async findOwnText(userId: string) {
    const res = await this.db.execute({
      sql: 'SELECT headline, bio FROM consultant_profiles WHERE user_id = ?',
      args: [userId],
    });
    const row = res.rows[0];
    return { headline: text(row?.headline), bio: text(row?.bio) };
  }

  async saveOwnText(userId: string, headline: string, bio: string): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO consultant_profiles (user_id, headline, bio, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET headline = excluded.headline, bio = excluded.bio,
                                               updated_at = excluded.updated_at`,
      args: [userId, headline, bio, Date.now()],
    });
  }
}
