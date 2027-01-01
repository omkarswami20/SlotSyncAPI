import { z } from 'zod';
import { pageFields } from '../../common/schemas.ts';

export const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
});

export const reviewsQuery = z.object(pageFields);

export type ReviewInput = z.output<typeof reviewSchema>;
export type ReviewsQuery = z.output<typeof reviewsQuery>;
