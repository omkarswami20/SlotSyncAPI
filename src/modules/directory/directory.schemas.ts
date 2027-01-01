import { z } from 'zod';
import { pageFields } from '../../common/schemas.ts';
import { applicationSchema } from '../consultants/consultants.schemas.ts';

/** The same limits as the application, whose text is the first version of the profile. */
export const profileSchema = applicationSchema;

const rupees = z.coerce.number().int().min(0).max(100_000).optional();
const minutes = z.coerce.number().int().min(15).max(240).optional();

export const searchQuery = z
  .object({
    q: z
      .string()
      .trim()
      .max(100)
      .default('')
      .describe('Words in the service, the name or the headline. All of them must occur.'),
    minPrice: rupees.describe('In rupees'),
    maxPrice: rupees.describe('In rupees. 0: free services only'),
    minDuration: minutes.describe('In minutes'),
    maxDuration: minutes.describe('In minutes'),
    minRating: z.coerce.number().min(1).max(5).optional(),
    favourites: z
      .enum(['true', 'false'])
      .default('false')
      .describe('true: only consultants I saved'),
    sort: z
      .enum(['name', 'price-low', 'price-high', 'rating'])
      .default('name')
      .describe('The price is that of the matching services. rating: best first'),
    ...pageFields,
  })
  .refine((q) => (q.minPrice ?? 0) <= (q.maxPrice ?? Infinity), {
    path: ['maxPrice'],
    message: 'Must not be below minPrice',
  })
  .refine((q) => (q.minDuration ?? 0) <= (q.maxDuration ?? Infinity), {
    path: ['maxDuration'],
    message: 'Must not be below minDuration',
  });

export type ProfileInput = z.output<typeof profileSchema>;
export type SearchQuery = z.output<typeof searchQuery>;
