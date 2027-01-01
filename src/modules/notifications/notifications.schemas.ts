import { z } from 'zod';

export const notificationsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const notificationIdParam = z.object({ id: z.uuid() });

export type NotificationsQuery = z.output<typeof notificationsQuery>;
export type NotificationIdParam = z.output<typeof notificationIdParam>;
