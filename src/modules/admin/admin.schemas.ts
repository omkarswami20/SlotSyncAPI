import { z } from 'zod';

export const listUsersQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const applicationsQuery = z.object({
  status: z
    .enum(['pending', 'approved', 'rejected'])
    .optional()
    .describe('Filter by status. Omit for all.'),
});

/** The body may be left out, as it was before there was a reason. */
export const rejectSchema = z
  .object({
    reason: z.string().trim().max(500, 'Use at most 500 characters.').optional(),
  })
  .optional();

export const idParam = z.object({ id: z.string().uuid() });

export {
  notificationsQuery as failedNotificationsQuery,
  statsQuery,
  type NotificationsQuery as FailedNotificationsQuery,
  type StatsQuery,
} from '../notifications/notifications.schemas.ts';

export type ListUsersQuery = z.output<typeof listUsersQuery>;
export type ApplicationsQuery = z.output<typeof applicationsQuery>;
export type RejectInput = z.output<typeof rejectSchema>;
export type IdParam = z.output<typeof idParam>;
