import { z } from 'zod';

export const applicationSchema = z.object({
  headline: z
    .string()
    .trim()
    .min(5, 'Headline must be at least 5 characters.')
    .max(100, 'Use at most 100 characters.'),
  bio: z
    .string()
    .trim()
    .min(20, 'Tell us a bit more (at least 20 characters).')
    .max(1000, 'Use at most 1000 characters.'),
});

export type ApplicationInput = z.output<typeof applicationSchema>;
