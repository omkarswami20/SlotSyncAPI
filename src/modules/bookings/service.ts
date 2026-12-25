import { randomUUID } from 'node:crypto';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../common/errors.ts';
import type { AuthUser } from '../../common/types.ts';
import { addDays, parseLocalDate, type LocalDate } from '../../common/time.ts';
import type { AvailabilityService } from '../availability/service.ts';
import { MAX_RANGE_DAYS } from '../availability/slots.ts';
import type { OfferingService } from '../services/service.ts';
import type { UserService } from '../users/service.ts';
import type { Booking, BookingRepository } from './repository.ts';

export type { Booking };

interface Deps {
  bookings: BookingRepository;
  services: OfferingService;
  availability: AvailabilityService;
  users: UserService;
  /** Platform share of the fee, in percent. */
  commissionPercent: number;
  /** Injectable clock, so tests do not depend on the real time. */
  now?: () => number;
}

const overlaps = (a: { startAt: number; endAt: number }, b: { startAt: number; endAt: number }) =>
  a.startAt < b.endAt && a.endAt > b.startAt;

export function createBookingService({
  bookings,
  services,
  availability,
  users,
  commissionPercent,
  now = Date.now,
}: Deps) {
  /**
   * `allowed`: slots the weekly rules give in the future. `free`: those not already taken.
   * The difference is what tells "someone just took it" apart from "that was never a slot".
   */
  async function freeSlots(
    consultantId: string,
    durationMinutes: number,
    from: LocalDate,
    to: LocalDate,
  ) {
    const { timezone, slots } = await availability.slotsFor(
      consultantId,
      durationMinutes,
      from,
      to,
    );
    const allowed = slots.filter((s) => s.startAt > now());
    if (allowed.length === 0) return { timezone, allowed, slots: [] };
    const first = allowed[0]!.startAt;
    const last = allowed[allowed.length - 1]!.endAt;
    const busy = await bookings.listBusy(consultantId, first, last);
    return { timezone, allowed, slots: allowed.filter((s) => !busy.some((b) => overlaps(s, b))) };
  }

  return {
    async listSlots(input: { consultantId: string; serviceId: string; from: string; to: string }) {
      const from = parseLocalDate(input.from);
      const to = parseLocalDate(input.to);
      if (!from || !to) throw badRequest('Dates must be YYYY-MM-DD.');
      const service = await services.findActive(input.serviceId);
      if (!service || service.consultantId !== input.consultantId) {
        throw notFound('Service not found.');
      }
      try {
        const { timezone, slots } = await freeSlots(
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
    },

    async book(customer: AuthUser, input: { serviceId: string; startAt: string }) {
      const service = await services.findActive(input.serviceId);
      if (!service) throw notFound('Service not found.');
      const consultantId = service.consultantId;
      if (consultantId === customer.id) {
        throw conflict('CANNOT_BOOK_SELF', 'You cannot book your own service.');
      }
      const consultant = await users.findById(consultantId);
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
      const { allowed, slots } = await freeSlots(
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
        await bookings.insert({
          id,
          consultantId,
          customerId: customer.id,
          serviceId: service.id,
          startAt: slot.startAt,
          endAt: slot.endAt,
          pricePaise: service.priceInr * 100,
          commissionPaise: Math.round(service.priceInr * commissionPercent),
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
      return bookings.findById(id);
    },

    listMine: (userId: string) => bookings.listForUser(userId),

    async platformEarnings() {
      const t = await bookings.totals();
      return { bookings: t.bookings, grossInr: t.gross / 100, commissionInr: t.commission / 100 };
    },

    async cancel(user: AuthUser, id: string) {
      const booking = await bookings.findById(id);
      // Hide other people's bookings entirely.
      if (!booking || (booking.customer.id !== user.id && booking.consultant.id !== user.id)) {
        throw notFound('Booking not found.');
      }
      if (booking.status === 'cancelled') {
        throw conflict('ALREADY_CANCELLED', 'This booking is already cancelled.');
      }
      if (booking.startAt <= now()) {
        throw forbidden('A booking that has already started cannot be cancelled.');
      }
      if (!(await bookings.cancel(id, user.id))) {
        throw conflict('ALREADY_CANCELLED', 'This booking is already cancelled.');
      }
      return bookings.findById(id);
    },
  };
}
export type BookingService = ReturnType<typeof createBookingService>;
