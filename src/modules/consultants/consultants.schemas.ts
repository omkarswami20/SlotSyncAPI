import { z } from 'zod';

export const applicationSchema = z.object({
  headline: z.string().trim().min(5, 'Headline must be at least 5 characters.').max(100),
  bio: z.string().trim().min(20, 'Tell us a bit more (at least 20 characters).').max(1000),
});

export type ApplicationInput = z.output<typeof applicationSchema>;
