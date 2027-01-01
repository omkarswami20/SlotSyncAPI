import { z } from 'zod';

export const earningsQuery = z.object({
  year: z.coerce
    .number()
    .int()
    .min(2000)
    .max(2100)
    .optional()
    .describe("In the consultant's time zone. The current year if left out"),
});

export type EarningsQuery = z.output<typeof earningsQuery>;
