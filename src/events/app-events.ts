import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { LOGGER } from '../logging/logger.ts';

/** Something was changed and saved. It says what to read again, never the new data itself. */
export type AppEvent =
  /** The times at which this person can be booked. */
  | { name: 'slots'; consultantId: string }
  | { name: 'bookings'; userIds: string[]; bookingId: string }
  /** `sessions`: some login sessions of these people may have ended. */
  | { name: 'notifications' | 'waitlist' | 'account' | 'sessions'; userIds: string[] };

type Listener = (event: AppEvent) => void;

/**
 * Tells the rest of this process about a change. Publish only after the transaction is committed.
 * In memory: several server instances would need a shared channel, such as Redis pub/sub.
 */
@Injectable()
export class AppEvents {
  private readonly listeners = new Set<Listener>();

  constructor(@Inject(LOGGER) private readonly logger: Logger) {}

  /** Never throws: the change is saved already, so its request must not fail because of a listener. */
  publish(event: AppEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        this.logger.error({ event: 'events.listener_failed', name: event.name, err }, 'Listener');
      }
    }
  }

  /** Returns the function that ends the subscription. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
