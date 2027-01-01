import { z } from 'zod';
import { isValidTimeZone } from '../../common/time.ts';

/** "HH:MM" (24:00 allowed as an end time) -> minutes after midnight. */
export function parseClock(value: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && minutes <= 1440 ? minutes : null;
}

/** Minutes after midnight -> "HH:MM". */
export const formatClock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export const clockTime = z
  .string()
  .refine((v) => parseClock(v) !== null, 'Use HH:MM, for example 09:30');

export const scheduleSchema = z
  .object({
    timezone: z.string().refine(isValidTimeZone, 'Unknown IANA time zone, e.g. Asia/Kolkata'),
    rules: z
      .array(
        z.object({
          weekday: z.number().int().min(0).max(6).describe('0 = Sunday'),
          start: clockTime,
          end: clockTime,
        }),
      )
      .max(50),
  })
  .superRefine((value, ctx) => {
    const seen: { weekday: number; start: number; end: number }[] = [];
    value.rules.forEach((r, i) => {
      const start = parseClock(r.start) ?? 0;
      const end = parseClock(r.end) ?? 0;
      if (end <= start) {
        ctx.addIssue({
          code: 'custom',
          path: ['rules', i, 'end'],
          message: 'End must be after start',
        });
        return;
      }
      if (seen.some((o) => o.weekday === r.weekday && o.start < end && o.end > start)) {
        ctx.addIssue({ code: 'custom', path: ['rules', i], message: 'Overlaps another rule' });
      }
      seen.push({ weekday: r.weekday, start, end });
    });
  });

export const bookingRulesSchema = z.object({
  bufferMinutes: z
    .number()
    .int()
    .min(0)
    .max(120)
    .multipleOf(5)
    .describe('Minutes kept free before and after every session you give'),
  minNoticeMinutes: z
    .number()
    .int()
    .min(0)
    .max(14 * 24 * 60)
    .describe('How long before its start a session can still be booked'),
});

export type BookingRules = z.output<typeof bookingRulesSchema>;
export type ScheduleInput = z.output<typeof scheduleSchema>;
