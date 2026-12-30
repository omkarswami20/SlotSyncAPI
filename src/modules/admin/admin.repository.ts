import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';

@Injectable()
export class AdminRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Suspends an account in one atomic batch: block it, end its login sessions and cancel the
   * bookings it was going to give as a consultant. It touches three tables on purpose, because a
   * half-done suspension would leave customers with a booking nobody will attend.
   */
  async suspend(userId: string, adminId: string, reason: string): Promise<void> {
    const now = Date.now();
    await this.db.batch(
      [
        { sql: "UPDATE users SET status = 'suspended' WHERE id = ?", args: [userId] },
        { sql: 'DELETE FROM sessions WHERE user_id = ?', args: [userId] },
        {
          sql: `UPDATE bookings
                  SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?
                  WHERE consultant_id = ? AND status = 'confirmed' AND start_at > ?`,
          args: [now, adminId, reason, userId, now],
        },
      ],
      'write',
    );
  }
}
