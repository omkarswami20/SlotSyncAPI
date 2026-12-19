import { z } from 'zod';
import { parseLocalDate } from '../../common/time.ts';

const localDate = z
  .string()
  .refine((v) => parseLocalDate(v) !== null, 'Use YYYY-MM-DD')
  .describe("A calendar date in the consultant's time zone");

export const slotsQuery = z.object({
  consultantId: z.uuid(),
  serviceId: z.uuid(),
  from: localDate,
  to: localDate,
});

export const createBookingSchema = z.object({
  serviceId: z.uuid(),
  startAt: z.iso.datetime().describe('Slot start from the slots endpoint, ISO 8601 UTC'),
});

export const bookingIdParam = z.object({ id: z.uuid() });
