import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { DB, type Db } from '../../db/client.ts';
import { withTransaction, type Tx } from '../../db/transaction.ts';
import { LOGGER } from '../../logging/logger.ts';
import { messagesFor, type BookingEvent } from './booking-messages.ts';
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
    const { change, saved } = await withTransaction(this.db, async (tx) => {
      const change = await makeChange(tx);
      return { change, saved: await this.save(tx, change, correlationId) };
    });
    for (const { bookingId, kind, payload } of saved) {
      this.logger.info(
        { event: 'outbox.saved', correlationId, bookingId, kind, type: payload.type },
        'Message saved',
      );
    }
    return change;
  }

  private async save(tx: Tx, change: BookingChange, correlationId: string) {
    if (!this.notiflow.enabled || change.bookingIds.length === 0) return [];
    const now = this.now();
    const bookings = await this.outbox.loadBookings(tx, change.bookingIds);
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
