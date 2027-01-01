import type { z } from 'zod';
import { applicationSchema } from '../consultants/consultants.schemas.ts';

/** The same limits as the application, whose text is the first version of the profile. */
export const profileSchema = applicationSchema;

export type ProfileInput = z.output<typeof profileSchema>;
