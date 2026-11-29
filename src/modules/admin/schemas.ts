import { z } from 'zod';

export const listUsersQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const applicationsQuery = z.object({
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
});

export const idParam = z.object({ id: z.string().uuid() });
