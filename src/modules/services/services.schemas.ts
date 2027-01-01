import { z } from 'zod';

export const createServiceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters.')
    .max(80, 'Use at most 80 characters.'),
  durationMinutes: z.number().int().min(15).max(240).multipleOf(5),
  priceInr: z.number().int().min(0).max(100_000).default(0).describe('Fee in whole rupees'),
});

export const serviceIdParam = z.object({ id: z.uuid() });

export type CreateServiceInput = z.output<typeof createServiceSchema>;
export type ServiceIdParam = z.output<typeof serviceIdParam>;
