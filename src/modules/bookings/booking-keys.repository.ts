import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { DB, type Db } from '../../db/client.ts';
import type { Tx } from '../../db/transaction.ts';

/** One person's key for one booking request. */
export interface BookingKey {
  userId: string;
  key: string;
  fingerprint: string;
  expiresAt: number;
}

@Injectable()
export class BookingKeysRepository {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  async find(userId: string, key: string) {
    const res = await this.db.execute({
      sql: `SELECT booking_id, fingerprint FROM booking_keys
            WHERE user_id = ? AND key = ? AND expires_at > ?`,
      args: [userId, key, this.now()],
    });
    const row = res.rows[0];
    return row ? { bookingId: String(row.booking_id), fingerprint: String(row.fingerprint) } : null;
  }

  /** In the transaction of the booking. Throws if the key is in use, which undoes the booking. */
  async save(tx: Tx, bookingId: string, k: BookingKey): Promise<void> {
    await tx.execute({
      sql: 'DELETE FROM booking_keys WHERE user_id = ? AND key = ? AND expires_at <= ?',
      args: [k.userId, k.key, this.now()],
    });
    await tx.execute({
      sql: `INSERT INTO booking_keys (user_id, key, fingerprint, booking_id, expires_at)
            VALUES (?, ?, ?, ?, ?)`,
      args: [k.userId, k.key, k.fingerprint, bookingId, k.expiresAt],
    });
  }

  async deleteExpired(): Promise<number> {
    const res = await this.db.execute({
      sql: 'DELETE FROM booking_keys WHERE expires_at <= ?',
      args: [this.now()],
    });
    return res.rowsAffected;
  }
}
