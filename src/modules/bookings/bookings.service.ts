import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { AppError, conflict, forbidden, notFound } from '../../common/errors.ts';
import type { AuthUser } from '../../common/types.ts';
import { ENV, type Env } from '../../config/env.ts';
import type { Slot } from '../availability/slots.ts';
import type { BookingKey } from './booking-keys.repository.ts';
import { BookingsRepository, type Booking } from './bookings.repository.ts';
import type {
  CreateBookingInput,
  ListBookingsQuery,
  RescheduleInput,
  RescheduleSlotsQuery,
  SlotsQuery,
} from './bookings.schemas.ts';
import { SlotFinder, slotTaken, type SlotSearch } from './slot-finder.service.ts';

export type { Booking, Slot };

const alreadyCancelled = () => conflict('ALREADY_CANCELLED', 'This booking is already cancelled.');
const alreadyThen = () => new AppError('INVALID_SLOT', 'The booking is already at that time.');

/** Where a booking can go: free for both people, not counting the booking itself. */
const moveSearch = (booking: Booking): SlotSearch => ({
  consultantId: booking.consultant.id,
  customerId: booking.customer.id,
  durationMinutes: booking.service.durationMinutes,
  exceptBookingId: booking.id,
});

/** The database triggers have the last word, also when two requests race. */
function toBookingError(err: unknown, customerBusyMessage: string): unknown {
  const message = err instanceof Error ? err.message : '';
  if (/CUSTOMER_BUSY/.test(message)) return conflict('CUSTOMER_BUSY', customerBusyMessage);
  if (/SLOT_TAKEN/.test(message)) return slotTaken();
  if (/CONSULTANT_INACTIVE/.test(message)) return notFound('Service not found.');
  if (/CUSTOMER_INACTIVE/.test(message)) {
    return new AppError('ACCOUNT_SUSPENDED', 'This account is suspended.');
  }
  return err;
}

/** Booking, rescheduling and cancelling. The double-booking guard lives in the database. */
@Injectable()
export class BookingsService {
  constructor(
    private readonly bookings: BookingsRepository,
    private readonly slots: SlotFinder,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** Times this customer can really book: the consultant and the customer are both free. */
  async listSlots(customer: AuthUser, input: SlotsQuery) {
    const service = await this.slots.requireBookable(input.serviceId);
    if (service.consultantId !== input.consultantId) throw notFound('Service not found.');
    const { consultantId, durationMinutes } = service;
    return this.slots.between({ consultantId, customerId: customer.id, durationMinutes }, input);
  }

  /** Times this booking can move to: both people are free, not counting the booking itself. */
  async listRescheduleSlots(user: AuthUser, id: string, input: RescheduleSlotsQuery) {
    const booking = await this.requireOwn(user, id);
    const { timezone, slots } = await this.slots.between(moveSearch(booking), input);
    return { timezone, slots: slots.filter((s) => s.startAt !== booking.startAt) };
  }

  async book(
    customer: AuthUser,
    input: CreateBookingInput,
    requestId: string,
    key?: BookingKey,
  ): Promise<Booking | null> {
    const service = await this.slots.requireBookable(input.serviceId);
    const { consultantId, durationMinutes } = service;
    if (consultantId === customer.id) {
      throw conflict('CANNOT_BOOK_SELF', 'You cannot book your own service.');
    }
    if (input.priceInr !== undefined && input.priceInr !== service.priceInr) {
      throw conflict('PRICE_CHANGED', 'The fee has changed. Please check it and book again.');
    }

    const slot = await this.slots.requireFree(input.startAt, {
      consultantId,
      customerId: customer.id,
      durationMinutes,
    });
    const id = randomUUID();
    try {
      await this.bookings.insert(
        {
          id,
          consultantId,
          customerId: customer.id,
          serviceId: service.id,
          startAt: slot.startAt,
          endAt: slot.endAt,
          pricePaise: service.priceInr * 100,
          commissionPaise: Math.round(service.priceInr * this.env.PLATFORM_COMMISSION_PERCENT),
        },
        requestId,
        key,
      );
    } catch (err) {
      throw toBookingError(err, 'You already have a session at that time.');
    }
    return this.bookings.findById(id);
  }

  /** Moves a booking in one step: if the new time is refused, nothing has changed. */
  async reschedule(
    user: AuthUser,
    id: string,
    input: RescheduleInput,
    requestId: string,
  ): Promise<Booking | null> {
    const booking = await this.requireOwn(user, id);
    this.assertCanChange(booking, 'rescheduled');
    if (Date.parse(input.startAt) === booking.startAt) throw alreadyThen();
    const slot = await this.slots.requireFree(input.startAt, moveSearch(booking));
    let moved: boolean;
    try {
      moved = await this.bookings.reschedule(id, slot, this.now(), requestId);
    } catch (err) {
      const iAmTheCustomer = booking.customer.id === user.id;
      throw toBookingError(
        err,
        `${iAmTheCustomer ? 'You already have' : 'The customer already has'} a session at that time.`,
      );
    }
    if (!moved) {
      // Somebody changed the booking after it was read above, so say what it is now.
      this.assertCanChange(await this.requireOwn(user, id), 'rescheduled');
      throw alreadyThen();
    }
    return this.bookings.findById(id);
  }

  findById(id: string): Promise<Booking | null> {
    return this.bookings.findById(id);
  }

  async listMine(userId: string, { view, page, limit }: ListBookingsQuery) {
    const { bookings, total } = await this.bookings.listForUser(userId, {
      view,
      now: this.now(),
      limit,
      offset: (page - 1) * limit,
    });
    return { bookings, page, limit, total };
  }

  async platformEarnings() {
    const t = await this.bookings.totals();
    return { bookings: t.bookings, grossInr: t.gross / 100, commissionInr: t.commission / 100 };
  }

  async cancel(user: AuthUser, id: string, requestId: string): Promise<Booking | null> {
    this.assertCanChange(await this.requireOwn(user, id), 'cancelled');
    if (!(await this.bookings.cancel(id, user.id, requestId))) throw alreadyCancelled();
    return this.bookings.findById(id);
  }

  /** True for the customer of a session that took place and has no review yet. */
  canReview(booking: Booking, userId: string): boolean {
    return (
      booking.customer.id === userId &&
      booking.status === 'confirmed' &&
      booking.endAt <= this.now() &&
      booking.review === null
    );
  }

  /** The agenda and the meeting link can change until the session ends, also during it. */
  canEditDetails(booking: Booking): boolean {
    return booking.status === 'confirmed' && booking.endAt > this.now();
  }

  /** Hides other people's bookings entirely. */
  async requireOwn(user: AuthUser, id: string): Promise<Booking> {
    const booking = await this.bookings.findById(id);
    if (!booking || (booking.customer.id !== user.id && booking.consultant.id !== user.id)) {
      throw notFound('Booking not found.');
    }
    return booking;
  }

  private assertCanChange(booking: Booking, change: 'cancelled' | 'rescheduled'): void {
    if (booking.status === 'cancelled') throw alreadyCancelled();
    if (booking.startAt <= this.now()) {
      throw forbidden(`A booking that has already started cannot be ${change}.`);
    }
  }
}
