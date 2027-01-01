import { Injectable } from '@nestjs/common';
import { conflict } from '../../common/errors.ts';
import { formatLocalDate, type LocalDate } from '../../common/time.ts';
import { AppEvents } from '../../events/app-events.ts';
import { AvailabilityRepository } from './availability.repository.ts';
import { parseClock, type BookingRules, type ScheduleInput } from './availability.schemas.ts';
import { ExceptionsRepository } from './exceptions.repository.ts';
import { generateSlots, MAX_RANGE_DAYS, type Rule, type Slot } from './slots.ts';

export interface Schedule {
  timezone: string | null;
  rules: Rule[];
}

/** A consultant's weekly working hours and time zone. */
@Injectable()
export class AvailabilityService {
  constructor(
    private readonly availability: AvailabilityRepository,
    private readonly exceptions: ExceptionsRepository,
    private readonly events: AppEvents,
  ) {}

  async getSchedule(consultantId: string): Promise<Schedule> {
    const [timezone, rules] = await Promise.all([
      this.availability.getTimezone(consultantId),
      this.availability.listRules(consultantId),
    ]);
    return { timezone, rules };
  }

  async setSchedule(consultantId: string, input: ScheduleInput): Promise<Schedule> {
    try {
      await this.availability.replaceSchedule(
        consultantId,
        input.timezone,
        input.rules.map((r) => ({
          weekday: r.weekday,
          startMinute: parseClock(r.start) ?? 0,
          endMinute: parseClock(r.end) ?? 0,
        })),
      );
    } catch (err) {
      // The database trigger is the last line of defence behind the schema check.
      if (err instanceof Error && /RULE_OVERLAP/.test(err.message)) {
        throw conflict('RULE_OVERLAP', 'Two availability rules overlap.');
      }
      throw err;
    }
    this.events.publish({ name: 'slots', consultantId });
    return this.getSchedule(consultantId);
  }

  getBookingRules(consultantId: string): Promise<BookingRules> {
    return this.availability.getBookingRules(consultantId);
  }

  async setBookingRules(consultantId: string, rules: BookingRules): Promise<BookingRules> {
    await this.availability.saveBookingRules(consultantId, rules);
    this.events.publish({ name: 'slots', consultantId });
    return this.getBookingRules(consultantId);
  }

  /** Every slot the weekly rules and the changed days allow (ignores existing bookings and the clock). */
  async slotsFor(
    consultantId: string,
    durationMinutes: number,
    from: LocalDate,
    to: LocalDate,
  ): Promise<{ timezone: string | null; slots: Slot[]; bookingRules: BookingRules }> {
    const [{ timezone, rules }, bookingRules] = await Promise.all([
      this.getSchedule(consultantId),
      this.getBookingRules(consultantId),
    ]);
    if (!timezone) return { timezone: null, slots: [], bookingRules };
    const exceptions = await this.exceptions.listFrom(
      consultantId,
      formatLocalDate(from),
      MAX_RANGE_DAYS,
    );
    return {
      timezone,
      bookingRules,
      slots: generateSlots({
        timeZone: timezone,
        rules,
        exceptions,
        durationMinutes,
        bufferMinutes: bookingRules.bufferMinutes,
        from,
        to,
      }),
    };
  }
}
