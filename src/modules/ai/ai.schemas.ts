import { z } from 'zod';
import { parseLocalDate } from '../../common/time.ts';

const isTimeZone = (value: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

export const parseRequestSchema = z.object({
  text: z.string().trim().min(3).max(200).describe('What the customer wants, in their own words'),
  timeZone: z.string().max(60).refine(isTimeZone, 'Unknown time zone'),
});

/** What the model must reply with. Anything else in the reply is ignored. */
export const modelReply = z.object({
  date: z
    .string()
    .refine((v) => parseLocalDate(v) !== null)
    .nullable()
    .catch(null),
  partOfDay: z.enum(['morning', 'afternoon', 'evening']).nullable().catch(null),
  maxPriceInr: z.number().nonnegative().nullable().catch(null),
  option: z.number().int().positive().nullable().catch(null),
});

export type ParseRequestInput = z.output<typeof parseRequestSchema>;
