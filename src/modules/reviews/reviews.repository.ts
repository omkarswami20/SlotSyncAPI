import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';

@Injectable()
export class ReviewsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** False if the booking already has a review, also when two requests race. */
  async insert(
    bookingId: string,
    rating: number,
    comment: string | null,
    createdAt: number,
  ): Promise<boolean> {
    const res = await this.db.execute({
      sql: `INSERT INTO reviews (booking_id, rating, comment, created_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(booking_id) DO NOTHING`,
      args: [bookingId, rating, comment, createdAt],
    });
    return res.rowsAffected > 0;
  }

  async listFor(consultantId: string, limit: number, offset: number) {
    const from = `FROM bookings b JOIN reviews r ON r.booking_id = b.id WHERE b.consultant_id = ?`;
    const [page, count] = await Promise.all([
      this.db.execute({
        sql: `SELECT r.rating, r.comment, r.created_at,
                     (SELECT full_name FROM users WHERE id = b.customer_id) AS author
              ${from} ORDER BY r.created_at DESC, r.booking_id LIMIT ? OFFSET ?`,
        args: [consultantId, limit, offset],
      }),
      this.db.execute({ sql: `SELECT COUNT(*) AS n ${from}`, args: [consultantId] }),
    ]);
    const reviews = page.rows.map((r) => ({
      author: String(r.author),
      rating: Number(r.rating),
      comment: r.comment == null ? null : String(r.comment),
      createdAt: Number(r.created_at),
    }));
    return { reviews, total: Number(count.rows[0]?.n ?? 0) };
  }
}
