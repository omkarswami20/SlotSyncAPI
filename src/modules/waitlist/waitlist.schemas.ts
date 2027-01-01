import { z } from 'zod';
import { localDate, pageFields } from '../../common/schemas.ts';

export const joinSchema = z.object({ serviceId: z.uuid(), date: localDate });
export const waitlistQuery = z.object(pageFields);

export type JoinInput = z.output<typeof joinSchema>;
export type WaitlistQuery = z.output<typeof waitlistQuery>;
