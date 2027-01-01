import { z } from 'zod';
import { isValidTimeZone, parseLocalDate } from './time.ts';

/** Query and body fields that several modules share. */
export const localDate = z
  .string()
  .refine((v) => parseLocalDate(v) !== null, 'Use YYYY-MM-DD')
  .meta({ format: 'date', description: "A calendar date in the consultant's time zone" });

export const timeZone = z
  .string()
  .max(64)
  .refine(isValidTimeZone, 'Unknown IANA time zone, e.g. Asia/Kolkata');

export const pageFields = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
};

export const uuidParam = z.object({ id: z.uuid() });
export type UuidParam = z.output<typeof uuidParam>;
