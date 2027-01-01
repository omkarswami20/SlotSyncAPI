import { z } from 'zod';

export const liveQuery = z.object({
  consultantId: z
    .uuid()
    .optional()
    .describe('The consultant whose free times the page is showing. Needs a customer account'),
});

export type LiveQuery = z.output<typeof liveQuery>;
