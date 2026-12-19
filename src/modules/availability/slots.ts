import { addDays, daysBetween, localToUtc, weekdayOf, type LocalDate } from '../../common/time.ts';

export interface Rule {
  weekday: number; // 0 = Sunday
  startMinute: number;
  endMinute: number;
}

export interface Slot {
  startAt: number; // UTC ms
  endAt: number; // UTC ms
}

export const MAX_RANGE_DAYS = 31;

/**
 * Pure function: every bookable slot the weekly rules produce between two local dates
 * (inclusive), in the consultant's time zone. It knows nothing about bookings or the clock.
 * A slot is `durationMinutes` long and slots start back to back from each rule's start.
 */
export function generateSlots(input: {
  timeZone: string;
  rules: readonly Rule[];
  durationMinutes: number;
  from: LocalDate;
  to: LocalDate;
}): Slot[] {
  const { timeZone, rules, durationMinutes, from, to } = input;
  const days = daysBetween(from, to);
  if (days < 0 || days >= MAX_RANGE_DAYS) throw new RangeError('Date range out of bounds.');

  const slots: Slot[] = [];
  for (let i = 0; i <= days; i++) {
    const date = addDays(from, i);
    const weekday = weekdayOf(date);
    for (const rule of rules) {
      if (rule.weekday !== weekday) continue;
      for (
        let minute = rule.startMinute;
        minute + durationMinutes <= rule.endMinute;
        minute += durationMinutes
      ) {
        const startAt = localToUtc(date, minute, timeZone);
        if (startAt === null) continue; // wall time skipped by a daylight-saving change
        slots.push({ startAt, endAt: startAt + durationMinutes * 60_000 });
      }
    }
  }
  return slots.sort((a, b) => a.startAt - b.startAt);
}
