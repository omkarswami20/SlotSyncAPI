import { z } from 'zod';

export const createServiceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  durationMinutes: z.number().int().min(15).max(240).multipleOf(5),
});

export const serviceIdParam = z.object({ id: z.uuid() });
