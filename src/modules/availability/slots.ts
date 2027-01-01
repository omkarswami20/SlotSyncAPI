import {
  addDays,
  daysBetween,
  formatLocalDate,
  localToUtc,
  weekdayOf,
  type LocalDate,
} from '../../common/time.ts';

export interface TimeRange {
  startMinute: number;
  endMinute: number;
}

export interface Rule extends TimeRange {
  weekday: number; // 0 = Sunday
}

/** The hours of one date instead of the weekly ones. No hours: the day is blocked. */
export interface DayException {
  date: string; // YYYY-MM-DD
  hours: TimeRange[];
}

export interface Slot {
  startAt: number; // UTC ms
  endAt: number; // UTC ms
}

export const MAX_RANGE_DAYS = 31;

/**
 * Pure function: every bookable slot the weekly rules, or the exception of a date, produce between
 * two local dates (inclusive), in the consultant's time zone. It knows nothing about bookings or the clock.
 * A slot is `durationMinutes` long and they start from each range's start, one after the
 * other with the buffer in between, so that a full day of sessions fits.
 */
export function generateSlots(input: {
  timeZone: string;
  rules: readonly Rule[];
  exceptions?: readonly DayException[];
  durationMinutes: number;
  bufferMinutes?: number;
  from: LocalDate;
  to: LocalDate;
}): Slot[] {
  const { timeZone, rules, exceptions = [], durationMinutes, bufferMinutes = 0 } = input;
  const { from, to } = input;
  const changedDays = new Map(exceptions.map((e) => [e.date, e.hours]));
  const days = daysBetween(from, to);
  if (days < 0 || days >= MAX_RANGE_DAYS) throw new RangeError('Date range out of bounds.');

  const slots: Slot[] = [];
  for (let i = 0; i <= days; i++) {
    const date = addDays(from, i);
    const weekday = weekdayOf(date);
    const hours =
      changedDays.get(formatLocalDate(date)) ?? rules.filter((r) => r.weekday === weekday);
    for (const range of hours) {
      for (
        let minute = range.startMinute;
        minute + durationMinutes <= range.endMinute;
        minute += durationMinutes + bufferMinutes
      ) {
        const startAt = localToUtc(date, minute, timeZone);
        if (startAt === null) continue; // wall time skipped by a daylight-saving change
        slots.push({ startAt, endAt: startAt + durationMinutes * 60_000 });
      }
    }
  }
  return slots.sort((a, b) => a.startAt - b.startAt);
}
