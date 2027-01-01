import { z } from 'zod';

export const notificationsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const preferencesSchema = z.strictObject({
  reminderEmails: z.boolean().describe('Mail me a reminder one hour before a session'),
});

const moment = z.iso.datetime({ offset: true }).optional();
export const statsQuery = z.object({
  from: moment.describe('Start of the period. Default: 30 days before `to`'),
  to: moment.describe('End of the period, not included. Default: now'),
});

export const notificationIdParam = z.object({ id: z.uuid() });

export type Preferences = z.output<typeof preferencesSchema>;
export type StatsQuery = z.output<typeof statsQuery>;
export type NotificationsQuery = z.output<typeof notificationsQuery>;
export type NotificationIdParam = z.output<typeof notificationIdParam>;
