import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import { withTransaction } from '../../db/transaction.ts';
import { AuditService, type Actor } from '../audit/audit.service.ts';
import { BookingOutbox } from '../notifications/booking-outbox.service.ts';

@Injectable()
export class AdminRepository {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly outbox: BookingOutbox,
    private readonly audit: AuditService,
  ) {}

  /**
   * Suspends an account in one transaction: block it, end its login sessions, cancel its future
   * bookings on either side, save the messages about them and note who did it. A half-done
   * suspension would leave somebody with a booking the other person will not attend.
   */
  async suspend(
    userId: string,
    admin: Actor,
    reasons: { consultant: string; customer: string },
  ): Promise<void> {
    const now = Date.now();
    await this.outbox.commit(admin.requestId, async (tx) => {
      const blocked = await tx.execute({
        sql: "UPDATE users SET status = 'suspended' WHERE id = ? AND status != 'suspended'",
        args: [userId],
      });
      if (blocked.rowsAffected > 0) {
        await this.audit.record(tx, admin, { action: 'user.suspended', targetId: userId, userId });
      }
      await tx.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [userId] });
      const cancelled = await tx.execute({
        sql: `UPDATE bookings
                SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?,
                    cancel_reason = CASE consultant_id WHEN ? THEN ? ELSE ? END
                WHERE (consultant_id = ? OR customer_id = ?) AND status = 'confirmed' AND start_at > ?
                RETURNING id`,
        args: [now, admin.id, userId, reasons.consultant, reasons.customer, userId, userId, now],
      });
      return { event: 'booking.cancelled', bookingIds: cancelled.rows.map((r) => String(r.id)) };
    });
  }

  /** Nothing changes, and nothing is noted, if the account is active already. */
  async unsuspend(userId: string, admin: Actor): Promise<void> {
    await withTransaction(this.db, async (tx) => {
      const res = await tx.execute({
        sql: "UPDATE users SET status = 'active' WHERE id = ? AND status = 'suspended'",
        args: [userId],
      });
      if (res.rowsAffected === 0) return;
      await this.audit.record(tx, admin, { action: 'user.unsuspended', targetId: userId, userId });
    });
  }
}
