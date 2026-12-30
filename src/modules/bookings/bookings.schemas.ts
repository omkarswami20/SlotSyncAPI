import { z } from 'zod';
import { parseLocalDate } from '../../common/time.ts';

const localDate = z
  .string()
  .refine((v) => parseLocalDate(v) !== null, 'Use YYYY-MM-DD')
  .meta({ format: 'date', description: "A calendar date in the consultant's time zone" });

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

export const listBookingsQuery = z.object({
  view: z
    .enum(['upcoming', 'history'])
    .optional()
    .describe(
      'upcoming: confirmed and not started, soonest first. history: everything else, latest first. Omit for all, oldest first.',
    ),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(100),
});

export const bookingIdParam = z.object({ id: z.uuid() });

export type SlotsQuery = z.output<typeof slotsQuery>;
export type CreateBookingInput = z.output<typeof createBookingSchema>;
export type ListBookingsQuery = z.output<typeof listBookingsQuery>;
export type BookingIdParam = z.output<typeof bookingIdParam>;
