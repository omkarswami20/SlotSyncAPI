import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../common/errors.ts';
import { addDays, parseLocalDate, type LocalDate } from '../../common/time.ts';
import type { AuthUser } from '../../common/types.ts';
import { ENV, type Env } from '../../config/env.ts';
import { AvailabilityService } from '../availability/availability.service.ts';
import { MAX_RANGE_DAYS, type Slot } from '../availability/slots.ts';
import { ServicesService } from '../services/services.service.ts';
import { UsersService } from '../users/users.service.ts';
import { BookingsRepository, type Booking } from './bookings.repository.ts';
import type {
  CreateBookingInput,
  ListBookingsQuery,
  RescheduleInput,
  RescheduleSlotsQuery,
  SlotsQuery,
} from './bookings.schemas.ts';

export type { Booking, Slot };

/** How far ahead people can book. Schedules and prices are not reliable beyond that. */
export const MAX_DAYS_AHEAD = 90;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** True if the slot is clear of every session, with `gapMs` between them. */
const isClear = (slot: Slot, sessions: Slot[], gapMs = 0) =>
  !sessions.some((s) => slot.startAt < s.endAt + gapMs && slot.endAt + gapMs > s.startAt);

/** "2 hours", "3 days", "90 minutes". */
function inWords(minutes: number): string {
  const [size, unit] =
    minutes % 1440 === 0 ? [1440, 'day'] : minutes % 60 === 0 ? [60, 'hour'] : [1, 'minute'];
  const count = minutes / size;
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

const slotTaken = () =>
  conflict('SLOT_TAKEN', 'That time was just taken. Please choose another one.');
const alreadyCancelled = () => conflict('ALREADY_CANCELLED', 'This booking is already cancelled.');
const alreadyThen = () => new AppError('INVALID_SLOT', 'The booking is already at that time.');

/** Whose slots, how long, and who else has to be free. */
interface SlotSearch {
  consultantId: string;
  durationMinutes: number;
  alsoFree?: string[];
  /** The booking that is being moved: its own time does not count as busy. */
  exceptBookingId?: string;
}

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

/** Free slots, booking, rescheduling and cancelling. The double-booking guard lives in the database. */
@Injectable()
export class BookingsService {
  constructor(
    private readonly bookings: BookingsRepository,
    private readonly services: ServicesService,
    private readonly availability: AvailabilityService,
    private readonly users: UsersService,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** Times this customer can really book: the consultant and the customer are both free. */
  async listSlots(customer: AuthUser, input: SlotsQuery) {
    const service = await this.requireBookable(input.serviceId);
    if (service.consultantId !== input.consultantId) throw notFound('Service not found.');
    return this.freeSlotsBetween(input, {
      consultantId: input.consultantId,
      durationMinutes: service.durationMinutes,
      alsoFree: [customer.id],
    });
  }

  /** Times this booking can move to: both people are free, not counting the booking itself. */
  async listRescheduleSlots(user: AuthUser, id: string, input: RescheduleSlotsQuery) {
    const booking = await this.requireOwn(user, id);
    const { timezone, slots } = await this.freeSlotsBetween(input, {
      consultantId: booking.consultant.id,
      durationMinutes: booking.service.durationMinutes,
      alsoFree: [booking.customer.id],
      exceptBookingId: id,
    });
    return { timezone, slots: slots.filter((s) => s.startAt !== booking.startAt) };
  }

  async book(
    customer: AuthUser,
    input: CreateBookingInput,
    requestId: string,
  ): Promise<Booking | null> {
    const service = await this.requireBookable(input.serviceId);
    const consultantId = service.consultantId;
    if (consultantId === customer.id) {
      throw conflict('CANNOT_BOOK_SELF', 'You cannot book your own service.');
    }

    const slot = await this.requireFreeSlot(input.startAt, {
      consultantId,
      durationMinutes: service.durationMinutes,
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
    const slot = await this.requireFreeSlot(input.startAt, {
      consultantId: booking.consultant.id,
      durationMinutes: booking.service.durationMinutes,
      exceptBookingId: id,
    });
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

  private latestStart(): number {
    return this.now() + MAX_DAYS_AHEAD * DAY_MS;
  }

  /** An active service of an active consultant. Anything else does not exist for a customer. */
  private async requireBookable(serviceId: string) {
    const service = await this.services.findActive(serviceId);
    const consultant = service && (await this.users.findById(service.consultantId));
    if (
      !consultant ||
      consultant.user.status !== 'active' ||
      !consultant.user.roles.includes('consultant')
    ) {
      throw notFound('Service not found.');
    }
    return service;
  }

  /** The free slots between two calendar dates from a query string. */
  private async freeSlotsBetween(dates: { from: string; to: string }, search: SlotSearch) {
    const from = parseLocalDate(dates.from);
    const to = parseLocalDate(dates.to);
    if (!from || !to) throw badRequest('Dates must be YYYY-MM-DD.');
    try {
      const { timezone, slots } = await this.freeSlots(search, from, to);
      return { timezone, slots };
    } catch (err) {
      if (err instanceof RangeError) {
        throw badRequest(
          `"to" must not be before "from" and the range at most ${MAX_RANGE_DAYS} days.`,
        );
      }
      throw err;
    }
  }

  /**
   * The requested start must be one of the slots the server itself would offer.
   * The client never decides what a valid slot is.
   */
  private async requireFreeSlot(wantedStart: string, search: SlotSearch) {
    const startAt = Date.parse(wantedStart);
    if (startAt > this.latestStart()) {
      throw new AppError(
        'TOO_FAR_AHEAD',
        `You can book at most ${MAX_DAYS_AHEAD} days ahead. Choose an earlier time.`,
      );
    }
    const day = new Date(startAt);
    const utcDay: LocalDate = {
      year: day.getUTCFullYear(),
      month: day.getUTCMonth() + 1,
      day: day.getUTCDate(),
    };
    const { allowed, slots, minNoticeMinutes } = await this.freeSlots(
      search,
      addDays(utcDay, -1), // a local date is always within one day of the UTC date
      addDays(utcDay, 1),
    );
    const slot = slots.find((s) => s.startAt === startAt);
    if (slot) return slot;
    if (allowed.some((a) => a.startAt === startAt)) throw slotTaken();
    if (startAt > this.now() && startAt < this.now() + minNoticeMinutes * MINUTE_MS) {
      throw new AppError(
        'TOO_SOON',
        `This consultant must be booked at least ${inWords(minNoticeMinutes)} ahead.`,
      );
    }
    throw new AppError('INVALID_SLOT', 'That time is not an available slot.');
  }

  /**
   * `allowed`: slots the consultant's hours give, from the minimum notice until the booking limit.
   * `slots`: those where the consultant has no other session within their buffer, and everybody in
   * `alsoFree` has none at the same time.
   * The difference is what tells "someone just took it" apart from "that was never a slot".
   */
  private async freeSlots(search: SlotSearch, from: LocalDate, to: LocalDate) {
    const { consultantId, durationMinutes, alsoFree = [], exceptBookingId } = search;
    const { timezone, slots, bookingRules } = await this.availability.slotsFor(
      consultantId,
      durationMinutes,
      from,
      to,
    );
    const { minNoticeMinutes } = bookingRules;
    const bufferMs = bookingRules.bufferMinutes * MINUTE_MS;
    const earliest = this.now() + minNoticeMinutes * MINUTE_MS;
    const allowed = slots.filter(
      (s) => s.startAt > this.now() && s.startAt >= earliest && s.startAt <= this.latestStart(),
    );
    if (allowed.length === 0) return { timezone, allowed, slots: [], minNoticeMinutes };
    const first = allowed[0]!.startAt;
    const last = allowed[allowed.length - 1]!.endAt;
    const [given, others] = await Promise.all([
      this.bookings.listBusy([consultantId], first - bufferMs, last + bufferMs, exceptBookingId),
      this.bookings.listBusy(alsoFree, first, last, exceptBookingId),
    ]);
    const free = allowed.filter((s) => isClear(s, given, bufferMs) && isClear(s, others));
    return { timezone, allowed, slots: free, minNoticeMinutes };
  }
}
