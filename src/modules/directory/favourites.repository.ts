import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';

@Injectable()
export class FavouritesRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async add(customerId: string, consultantId: string): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO favourites (customer_id, consultant_id, created_at) VALUES (?, ?, ?)
            ON CONFLICT DO NOTHING`,
      args: [customerId, consultantId, Date.now()],
    });
  }

  async remove(customerId: string, consultantId: string): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM favourites WHERE customer_id = ? AND consultant_id = ?',
      args: [customerId, consultantId],
    });
  }

  async has(customerId: string, consultantId: string): Promise<boolean> {
    const res = await this.db.execute({
      sql: 'SELECT 1 FROM favourites WHERE customer_id = ? AND consultant_id = ?',
      args: [customerId, consultantId],
    });
    return res.rows.length > 0;
  }
}
