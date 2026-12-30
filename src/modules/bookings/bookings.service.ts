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
import type { CreateBookingInput, SlotsQuery } from './bookings.schemas.ts';

export type { Booking };

const overlaps = (a: { startAt: number; endAt: number }, b: { startAt: number; endAt: number }) =>
  a.startAt < b.endAt && a.endAt > b.startAt;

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

  async listSlots(input: SlotsQuery) {
    const from = parseLocalDate(input.from);
    const to = parseLocalDate(input.to);
    if (!from || !to) throw badRequest('Dates must be YYYY-MM-DD.');
    const service = await this.services.findActive(input.serviceId);
    if (!service || service.consultantId !== input.consultantId) {
      throw notFound('Service not found.');
    }
    try {
      const { timezone, slots } = await this.freeSlots(
        input.consultantId,
        service.durationMinutes,
        from,
        to,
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
    const service = await this.services.findActive(input.serviceId);
    if (!service) throw notFound('Service not found.');
    const consultantId = service.consultantId;
    if (consultantId === customer.id) {
      throw conflict('CANNOT_BOOK_SELF', 'You cannot book your own service.');
    }
    const consultant = await this.users.findById(consultantId);
    if (
      !consultant ||
      consultant.user.status !== 'active' ||
      !consultant.user.roles.includes('consultant')
    ) {
      throw notFound('Service not found.');
    }

    // The requested start must be one of the slots the server itself would offer.
    // The client never decides what a valid slot is.
    const startAt = Date.parse(input.startAt);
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
      if (allowed.some((a) => a.startAt === startAt)) {
        throw conflict('SLOT_TAKEN', 'That slot was just booked by someone else.');
      }
      throw new AppError(422, 'INVALID_SLOT', 'That time is not an available slot.');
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
        throw conflict('CUSTOMER_BUSY', 'You already have a booking at that time.');
      }
      if (err instanceof Error && /SLOT_TAKEN/.test(err.message)) {
        throw conflict('SLOT_TAKEN', 'That slot was just booked by someone else.');
      }
      throw err;
    }
    return this.bookings.findById(id);
  }

  listMine(userId: string): Promise<Booking[]> {
    return this.bookings.listForUser(userId);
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

  /**
   * `allowed`: slots the weekly rules give in the future. `slots`: those not already taken.
   * The difference is what tells "someone just took it" apart from "that was never a slot".
   */
  private async freeSlots(
    consultantId: string,
    durationMinutes: number,
    from: LocalDate,
    to: LocalDate,
  ) {
    const { timezone, slots } = await this.availability.slotsFor(
      consultantId,
      durationMinutes,
      from,
      to,
    );
    const allowed = slots.filter((s) => s.startAt > this.now());
    if (allowed.length === 0) return { timezone, allowed, slots: [] };
    const first = allowed[0]!.startAt;
    const last = allowed[allowed.length - 1]!.endAt;
    const busy = await this.bookings.listBusy(consultantId, first, last);
    return { timezone, allowed, slots: allowed.filter((s) => !busy.some((b) => overlaps(s, b))) };
  }
}
