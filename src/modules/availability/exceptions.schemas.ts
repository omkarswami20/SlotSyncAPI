import { z } from 'zod';
import { localDate, pageFields } from '../../common/schemas.ts';
import { clockTime, parseClock } from './availability.schemas.ts';

/** Every range ends after it starts, and the next one starts after that. */
function areSeparateRanges(hours: { start: string; end: string }[]): boolean {
  const sorted = hours
    .map((h) => ({ start: parseClock(h.start) ?? 0, end: parseClock(h.end) ?? 0 }))
    .sort((a, b) => a.start - b.start);
  return sorted.every((h, i) => h.end > h.start && (i === 0 || h.start >= sorted[i - 1]!.end));
}

export const exceptionSchema = z.object({
  date: localDate,
  hours: z
    .array(z.object({ start: clockTime, end: clockTime }))
    .max(10)
    .refine(areSeparateRanges, 'Each range must end after it starts, and ranges may not overlap')
    .describe('The hours of that day. An empty list blocks the day.'),
});

export const exceptionsQuery = z.object(pageFields);

export type ExceptionInput = z.output<typeof exceptionSchema>;
export type ExceptionsQuery = z.output<typeof exceptionsQuery>;
