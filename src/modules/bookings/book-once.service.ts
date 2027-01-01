import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { conflict } from '../../common/errors.ts';
import type { AuthUser } from '../../common/types.ts';
import { BookingKeysRepository, type BookingKey } from './booking-keys.repository.ts';
import type { CreateBookingInput } from './bookings.schemas.ts';
import { BookingsService, type Booking } from './bookings.service.ts';

const KEY_LIFETIME_MS = 24 * 60 * 60_000;

/** The same request always gives the same fingerprint, however the time was written. */
const fingerprintOf = ({ serviceId, startAt, priceInr }: CreateBookingInput) =>
  createHash('sha256')
    .update(JSON.stringify([serviceId, Date.parse(startAt), priceInr ?? null]))
    .digest('hex');

/** Booking with an Idempotency-Key: repeating a request never books twice. */
@Injectable()
export class BookOnceService {
  constructor(
    private readonly bookings: BookingsService,
    private readonly keys: BookingKeysRepository,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** `replayed`: this is the booking of an earlier request with the same key. */
  async book(
    customer: AuthUser,
    input: CreateBookingInput,
    requestId: string,
    key?: string,
  ): Promise<{ booking: Booking | null; replayed: boolean }> {
    if (key === undefined) {
      return { booking: await this.bookings.book(customer, input, requestId), replayed: false };
    }
    const bookingKey: BookingKey = {
      userId: customer.id,
      key,
      fingerprint: fingerprintOf(input),
      expiresAt: this.now() + KEY_LIFETIME_MS,
    };
    const earlier = await this.findEarlier(bookingKey);
    if (earlier) return { booking: earlier, replayed: true };
    try {
      const booking = await this.bookings.book(customer, input, requestId, bookingKey);
      return { booking, replayed: false };
    } catch (err) {
      // A double click: the slot may have been taken by the other request with our own key.
      const twin = await this.findEarlier(bookingKey);
      if (twin) return { booking: twin, replayed: true };
      throw err;
    }
  }

  private async findEarlier({ userId, key, fingerprint }: BookingKey): Promise<Booking | null> {
    const found = await this.keys.find(userId, key);
    if (!found) return null;
    if (found.fingerprint !== fingerprint) {
      throw conflict('IDEMPOTENCY_CONFLICT', 'This key was already used for another booking.');
    }
    return this.bookings.findById(found.bookingId);
  }
}
