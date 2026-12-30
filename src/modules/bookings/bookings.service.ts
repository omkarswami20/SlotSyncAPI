import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../common/errors.ts';
import { addDays, parseLocalDate, type LocalDate } from '../../common/time.ts';
import type { AuthUser } from '../../common/types.ts';
import { ENV, type Env } from '../../config/env.ts';
import { AvailabilityService } from '../availability/availability.service.ts';
import { MAX_RANGE_DAYS } from '../availability/slots.ts';
import { ServicesService } from '../services/services.service.ts';
import { UsersService } from '../users/users.service.ts';
import { BookingsRepository, type Booking } from './bookings.repository.ts';
import type { CreateBookingInput, ListBookingsQuery, SlotsQuery } from './bookings.schemas.ts';

export type { Booking };

/** How far ahead people can book. Schedules and prices are not reliable beyond that. */
export const MAX_DAYS_AHEAD = 90;
const DAY_MS = 86_400_000;

const overlaps = (a: { startAt: number; endAt: number }, b: { startAt: number; endAt: number }) =>
  a.startAt < b.endAt && a.endAt > b.startAt;

const slotTaken = () =>
  conflict('SLOT_TAKEN', 'That time was just taken. Please choose another one.');

/** Free slots, booking and cancelling. The double-booking guard lives in the database. */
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
    const from = parseLocalDate(input.from);
    const to = parseLocalDate(input.to);
    if (!from || !to) throw badRequest('Dates must be YYYY-MM-DD.');
    const service = await this.requireBookable(input.serviceId);
    if (service.consultantId !== input.consultantId) throw notFound('Service not found.');
    try {
      const { timezone, slots } = await this.freeSlots(
        input.consultantId,
        service.durationMinutes,
        from,
        to,
        [customer.id],
      );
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

  async book(customer: AuthUser, input: CreateBookingInput): Promise<Booking | null> {
    const service = await this.requireBookable(input.serviceId);
    const consultantId = service.consultantId;
    if (consultantId === customer.id) {
      throw conflict('CANNOT_BOOK_SELF', 'You cannot book your own service.');
    }

    // The requested start must be one of the slots the server itself would offer.
    // The client never decides what a valid slot is.
    const startAt = Date.parse(input.startAt);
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
    const { allowed, slots } = await this.freeSlots(
      consultantId,
      service.durationMinutes,
      addDays(utcDay, -1), // a local date is always within one day of the UTC date
      addDays(utcDay, 1),
    );
    const slot = slots.find((s) => s.startAt === startAt);
    if (!slot) {
      if (allowed.some((a) => a.startAt === startAt)) throw slotTaken();
      throw new AppError('INVALID_SLOT', 'That time is not an available slot.');
    }

    const id = randomUUID();
    try {
      await this.bookings.insert({
        id,
        consultantId,
        customerId: customer.id,
        serviceId: service.id,
        startAt: slot.startAt,
        endAt: slot.endAt,
        pricePaise: service.priceInr * 100,
        commissionPaise: Math.round(service.priceInr * this.env.PLATFORM_COMMISSION_PERCENT),
      });
    } catch (err) {
      // The database triggers have the last word, also when two requests race.
      if (err instanceof Error && /CUSTOMER_BUSY/.test(err.message)) {
        throw conflict('CUSTOMER_BUSY', 'You already have a session at that time.');
      }
      if (err instanceof Error && /SLOT_TAKEN/.test(err.message)) throw slotTaken();
      if (err instanceof Error && /CONSULTANT_INACTIVE/.test(err.message)) {
        throw notFound('Service not found.');
      }
      throw err;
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

  async cancel(user: AuthUser, id: string): Promise<Booking | null> {
    const booking = await this.bookings.findById(id);
    // Hide other people's bookings entirely.
    if (!booking || (booking.customer.id !== user.id && booking.consultant.id !== user.id)) {
      throw notFound('Booking not found.');
    }
    if (booking.status === 'cancelled') {
      throw conflict('ALREADY_CANCELLED', 'This booking is already cancelled.');
    }
    if (booking.startAt <= this.now()) {
      throw forbidden('A booking that has already started cannot be cancelled.');
    }
    if (!(await this.bookings.cancel(id, user.id))) {
      throw conflict('ALREADY_CANCELLED', 'This booking is already cancelled.');
    }
    return this.bookings.findById(id);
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

  /**
   * `allowed`: slots the weekly rules give, from now until the booking limit. `slots`: those where
   * the consultant, and everybody in `alsoFree`, has no other session.
   * The difference is what tells "someone just took it" apart from "that was never a slot".
   */
  private async freeSlots(
    consultantId: string,
    durationMinutes: number,
    from: LocalDate,
    to: LocalDate,
    alsoFree: string[] = [],
  ) {
    const { timezone, slots } = await this.availability.slotsFor(
      consultantId,
      durationMinutes,
      from,
      to,
    );
    const allowed = slots.filter((s) => s.startAt > this.now() && s.startAt <= this.latestStart());
    if (allowed.length === 0) return { timezone, allowed, slots: [] };
    const first = allowed[0]!.startAt;
    const last = allowed[allowed.length - 1]!.endAt;
    const busy = await this.bookings.listBusy([consultantId, ...alsoFree], first, last);
    return { timezone, allowed, slots: allowed.filter((s) => !busy.some((b) => overlaps(s, b))) };
  }
}
