import { conflict } from '../../common/errors.ts';
import type { LocalDate } from '../../common/time.ts';
import type { AvailabilityRepository } from './repository.ts';
import { parseClock } from './schemas.ts';
import { generateSlots, type Slot } from './slots.ts';

export interface ScheduleInput {
  timezone: string;
  rules: { weekday: number; start: string; end: string }[];
}

export function createAvailabilityService(repo: AvailabilityRepository) {
  async function getSchedule(consultantId: string) {
    const [timezone, rules] = await Promise.all([
      repo.getTimezone(consultantId),
      repo.listRules(consultantId),
    ]);
    return { timezone, rules };
  }

  return {
    getSchedule,

    async setSchedule(consultantId: string, input: ScheduleInput) {
      try {
        await repo.replaceSchedule(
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
      return getSchedule(consultantId);
    },

    /** Every slot the weekly rules allow (ignores existing bookings and the clock). */
    async slotsFor(
      consultantId: string,
      durationMinutes: number,
      from: LocalDate,
      to: LocalDate,
    ): Promise<{ timezone: string | null; slots: Slot[] }> {
      const { timezone, rules } = await getSchedule(consultantId);
      if (!timezone) return { timezone: null, slots: [] };
      return {
        timezone,
        slots: generateSlots({ timeZone: timezone, rules, durationMinutes, from, to }),
      };
    },
  };
}
export type AvailabilityService = ReturnType<typeof createAvailabilityService>;
