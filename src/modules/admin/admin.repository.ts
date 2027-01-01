import { Injectable } from '@nestjs/common';
import { BookingOutbox } from '../notifications/booking-outbox.service.ts';

@Injectable()
export class AdminRepository {
  constructor(private readonly outbox: BookingOutbox) {}

  /**
   * Suspends an account in one transaction: block it, end its login sessions, cancel the bookings
   * it was going to give as a consultant and save the messages about them. A half-done suspension
   * would leave customers with a booking nobody will attend.
   */
  async suspend(
    userId: string,
    adminId: string,
    reason: string,
    correlationId: string,
  ): Promise<void> {
    const now = Date.now();
    await this.outbox.commit(correlationId, async (tx) => {
      await tx.execute({
        sql: "UPDATE users SET status = 'suspended' WHERE id = ?",
        args: [userId],
      });
      await tx.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [userId] });
      const cancelled = await tx.execute({
        sql: `UPDATE bookings
                SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?
                WHERE consultant_id = ? AND status = 'confirmed' AND start_at > ?
                RETURNING id`,
        args: [now, adminId, reason, userId, now],
      });
      return { event: 'booking.cancelled', bookingIds: cancelled.rows.map((r) => String(r.id)) };
    });
  }
}
