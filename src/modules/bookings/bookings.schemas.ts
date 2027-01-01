import { z } from 'zod';
import { localDate } from '../../common/schemas.ts';

export const slotsQuery = z.object({
  consultantId: z.uuid(),
  serviceId: z.uuid(),
  from: localDate,
  to: localDate,
});

export const rescheduleSlotsQuery = slotsQuery.pick({ from: true, to: true });

export const createBookingSchema = z.object({
  serviceId: z.uuid(),
  startAt: z.iso.datetime().describe('Slot start from the slots endpoint, ISO 8601 UTC'),
  priceInr: z
    .number()
    .min(0)
    .optional()
    .describe('The fee you were shown. 409 PRICE_CHANGED if it is another one by now'),
});

export const idempotencyKey = z
  .string()
  .regex(/^[\x21-\x7e]{1,200}$/, 'Idempotency-Key: 1 to 200 visible characters, no spaces')
  .optional();

export const rescheduleSchema = createBookingSchema.pick({ startAt: true });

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

export const agendaSchema = z.object({
  agenda: z.string().trim().min(1).max(1000).nullable(),
});

export const meetingLinkSchema = z.object({
  // normalize: what is stored is what a browser would open, without hidden line breaks or tabs.
  meetingLink: z
    .url({
      protocol: /^https$/,
      normalize: true,
      error: 'Must be a link that starts with https://',
    })
    .max(500)
    .nullable(),
});

export type AgendaInput = z.output<typeof agendaSchema>;
export type MeetingLinkInput = z.output<typeof meetingLinkSchema>;
export type SlotsQuery = z.output<typeof slotsQuery>;
export type RescheduleSlotsQuery = z.output<typeof rescheduleSlotsQuery>;
export type RescheduleInput = z.output<typeof rescheduleSchema>;
export type CreateBookingInput = z.output<typeof createBookingSchema>;
export type ListBookingsQuery = z.output<typeof listBookingsQuery>;
export type BookingIdParam = z.output<typeof bookingIdParam>;
