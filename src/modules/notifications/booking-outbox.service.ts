import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { DB, type Db } from '../../db/client.ts';
import { withTransaction, type Tx } from '../../db/transaction.ts';
import { AppEvents } from '../../events/app-events.ts';
import { LOGGER } from '../../logging/logger.ts';
import { messagesFor, type BookingDetails, type BookingEvent } from './booking-messages.ts';
import { NotiflowClient } from './notiflow.client.ts';
import { OutboxRepository } from './outbox.repository.ts';

/** What a change did, so that the right messages are saved with it. */
export interface BookingChange {
  event: BookingEvent;
  bookingIds: string[];
  previousStartAt?: number;
}

/** The only way for other modules to change a booking and tell people about it. */
@Injectable()
export class BookingOutbox {
  constructor(
    private readonly outbox: OutboxRepository,
    private readonly notiflow: NotiflowClient,
    private readonly events: AppEvents,
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /**
   * Runs `makeChange` and saves its messages in one transaction: both are stored, or neither is.
   * Nothing is sent here, so a booking never waits for the notification service.
   */
  async commit(
    correlationId: string,
    makeChange: (tx: Tx) => Promise<BookingChange>,
  ): Promise<BookingChange> {
    const { change, bookings, saved } = await withTransaction(this.db, async (tx) => {
      const change = await makeChange(tx);
      const bookings = change.bookingIds.length
        ? await this.outbox.loadBookings(tx, change.bookingIds)
        : [];
      return { change, bookings, saved: await this.save(tx, change, bookings, correlationId) };
    });
    for (const { bookingId, kind, payload } of saved) {
      this.logger.info(
        { event: 'outbox.saved', correlationId, bookingId, kind, type: payload.type },
        'Message saved',
      );
    }
    for (const { id, customer, consultant } of bookings) {
      this.events.publish({
        name: 'bookings',
        userIds: [customer.id, consultant.id],
        bookingId: id,
      });
      // The customer may be a consultant too, who cannot be booked at that time.
      for (const consultantId of [consultant.id, customer.id]) {
        this.events.publish({ name: 'slots', consultantId });
      }
    }
    return change;
  }

  private async save(
    tx: Tx,
    change: BookingChange,
    bookings: BookingDetails[],
    correlationId: string,
  ) {
    if (!this.notiflow.enabled || bookings.length === 0) return [];
    const now = this.now();
    const messages = bookings.flatMap((b) =>
      messagesFor(change.event, b, now, change.previousStartAt).map((m) => ({
        ...m,
        bookingId: b.id,
      })),
    );
    await this.outbox.insert(tx, messages, correlationId, now);
    return messages;
  }
}
