import { z } from 'zod';

const name = z
  .string()
  .trim()
  .min(2, 'Use at least 2 characters.')
  .max(80, 'Use at most 80 characters.');
const durationMinutes = z.number().int().min(15).max(240).multipleOf(5);
const priceInr = z.number().int().min(0).max(100_000).describe('Fee in whole rupees');

export const createServiceSchema = z.object({
  name,
  durationMinutes,
  priceInr: priceInr.default(0),
});

export const updateServiceSchema = z
  .object({ name, durationMinutes, priceInr })
  .partial()
  .refine((o) => Object.values(o).some((v) => v !== undefined), 'Send at least one field.');

export const serviceIdParam = z.object({ id: z.uuid() });

export type CreateServiceInput = z.output<typeof createServiceSchema>;
export type UpdateServiceInput = z.output<typeof updateServiceSchema>;
export type ServiceIdParam = z.output<typeof serviceIdParam>;
