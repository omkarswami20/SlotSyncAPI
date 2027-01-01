import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import type { Tx } from '../../db/transaction.ts';
import { AppEvents } from '../../events/app-events.ts';
import { messagesFor, type BookingEvent } from './booking-messages.ts';
import { MessageOutbox } from './message-outbox.service.ts';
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
    private readonly messages: MessageOutbox,
    private readonly outbox: OutboxRepository,
    private readonly events: AppEvents,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  async commit(
    correlationId: string,
    makeChange: (tx: Tx) => Promise<BookingChange>,
  ): Promise<BookingChange> {
    const { change, bookings } = await this.messages.commit(correlationId, async (tx) => {
      const change = await makeChange(tx);
      const { event, bookingIds, previousStartAt } = change;
      const bookings = bookingIds.length > 0 ? await this.outbox.loadBookings(tx, bookingIds) : [];
      const now = this.now();
      const messages = bookings.flatMap((b) => messagesFor(event, b, now, previousStartAt));
      return { change, bookings, messages };
    });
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
}
