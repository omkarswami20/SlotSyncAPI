import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { AppError, badRequest, conflict, notFound } from '../../common/errors.ts';
import {
  addDays,
  formatLocalDate,
  parseLocalDate,
  toLocal,
  type LocalDate,
} from '../../common/time.ts';
import { AvailabilityService } from '../availability/availability.service.ts';
import { MAX_RANGE_DAYS, type Slot } from '../availability/slots.ts';
import { ServicesService } from '../services/services.service.ts';
import { UsersService } from '../users/users.service.ts';
import { BookingsRepository } from './bookings.repository.ts';

/** How far ahead people can book. Schedules and prices are not reliable beyond that. */
export const MAX_DAYS_AHEAD = 90;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Whose slots, for whom, and how long. */
export interface SlotSearch {
  consultantId: string;
  customerId: string;
  durationMinutes: number;
  /** The booking that is being moved: its own time does not count as busy. */
  exceptBookingId?: string;
}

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

export const slotTaken = () =>
  conflict('SLOT_TAKEN', 'That time was just taken. Please choose another one.');

/** Which times can be booked. The server decides this, never the client. */
@Injectable()
export class SlotFinder {
  constructor(
    private readonly bookings: BookingsRepository,
    private readonly services: ServicesService,
    private readonly availability: AvailabilityService,
    private readonly users: UsersService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** An active service of an active consultant. Anything else does not exist for a customer. */
  async requireBookable(serviceId: string) {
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

  /** The free slots between two calendar dates from a query string, and the days that have any slot at all. */
  async between(search: SlotSearch, dates: { from: string; to: string }) {
    const from = parseLocalDate(dates.from);
    const to = parseLocalDate(dates.to);
    if (!from || !to) throw badRequest('Dates must be YYYY-MM-DD.');
    try {
      const { timezone, allowed, free } = await this.find(search, from, to);
      const dayOf = (slot: Slot) => formatLocalDate(toLocal(slot.startAt, timezone!).date);
      return { timezone, slots: free, bookableDates: [...new Set(allowed.map(dayOf))] };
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
   * The requested start must be one of the slots the server itself would offer. Whether the customer
   * is busy is left to the database, which answers CUSTOMER_BUSY.
   */
  async requireFree(wantedStart: string, search: SlotSearch): Promise<Slot> {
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
    const { allowed, open, minNoticeMinutes } = await this.find(
      search,
      addDays(utcDay, -1), // a local date is always within one day of the UTC date
      addDays(utcDay, 1),
    );
    const slot = open.find((s) => s.startAt === startAt);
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
   * `open`: those where the consultant has nothing else within their buffer, and no time held for somebody else.
   * `free`: those of them where the customer has no session either.
   * The difference is what tells "someone just took it" apart from "that was never a slot".
   */
  async find(search: SlotSearch, from: LocalDate, to: LocalDate) {
    const { consultantId, customerId, durationMinutes, exceptBookingId } = search;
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
    if (allowed.length === 0) {
      return { timezone, allowed, open: [], free: [], minNoticeMinutes };
    }
    const first = allowed[0]!.startAt;
    const last = allowed[allowed.length - 1]!.endAt;
    const [given, others] = await Promise.all([
      this.bookings.listBusy(consultantId, customerId, {
        fromMs: first - bufferMs,
        toMs: last + bufferMs,
        exceptId: exceptBookingId,
      }),
      this.bookings.listBusy(customerId, customerId, {
        fromMs: first,
        toMs: last,
        exceptId: exceptBookingId,
      }),
    ]);
    const open = allowed.filter((s) => isClear(s, given, bufferMs));
    const free = open.filter((s) => isClear(s, others));
    return { timezone, allowed, open, free, minNoticeMinutes };
  }

  private latestStart(): number {
    return this.now() + MAX_DAYS_AHEAD * DAY_MS;
  }
}
