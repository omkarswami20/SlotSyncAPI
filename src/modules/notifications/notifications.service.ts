import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { AppError, badRequest, conflict, notFound } from '../../common/errors.ts';
import { AppEvents } from '../../events/app-events.ts';
import { LOGGER } from '../../logging/logger.ts';
import { NotiflowClient, NotiflowError, type NotiflowNotification } from './notiflow.client.ts';
import type { NotificationsQuery, Preferences, StatsQuery } from './notifications.schemas.ts';

const STATS_PERIOD_MS = 30 * 86_400_000;

/** What a message is about: a booking, or an entry of a waitlist. */
const subjectOf = ({ type, referenceId }: NotiflowNotification) =>
  type === 'waitlist.offer'
    ? { bookingId: null, waitlistId: referenceId }
    : { bookingId: referenceId, waitlistId: null };

const present = (n: NotiflowNotification) => ({
  id: n.id,
  type: n.type,
  title: n.title,
  message: n.message,
  ...subjectOf(n),
  readAt: n.readAt,
  createdAt: n.createdAt,
});

const presentForAdmin = (n: NotiflowNotification) => ({
  ...present(n),
  status: n.status,
  attempts: n.attempts,
  lastError: n.lastError,
});

/** Our own view of the notification service: our shapes and our errors, never its own. */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly notiflow: NotiflowClient,
    private readonly events: AppEvents,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async list(userId: string, { page, limit }: NotificationsQuery, correlationId: string) {
    const inbox = await this.ask(correlationId, () =>
      this.notiflow.listFor(userId, page, limit, correlationId),
    );
    return { ...inbox, notifications: inbox.notifications.map(present) };
  }

  async markRead(userId: string, id: string, correlationId: string) {
    const { notification } = await this.ask(
      correlationId,
      () => this.notiflow.markRead(id, userId, correlationId),
      { 404: notFound('Notification not found.') },
    );
    this.events.publish({ name: 'notifications', userIds: [userId] }); // other open tabs
    return present(notification);
  }

  async markAllRead(userId: string, correlationId: string) {
    const result = await this.ask(correlationId, () =>
      this.notiflow.markAllRead(userId, correlationId),
    );
    if (result.updated > 0) this.events.publish({ name: 'notifications', userIds: [userId] });
    return result;
  }

  getPreferences(userId: string, correlationId: string) {
    return this.ask(correlationId, () => this.notiflow.getPreferences(userId, correlationId));
  }

  setPreferences(userId: string, preferences: Preferences, correlationId: string) {
    return this.ask(correlationId, () =>
      this.notiflow.setPreferences(userId, preferences, correlationId),
    );
  }

  /** How well emails are delivered, in a period. */
  async stats(query: StatsQuery, correlationId: string) {
    const to = query.to ? Date.parse(query.to) : this.now();
    const from = query.from ? Date.parse(query.from) : to - STATS_PERIOD_MS;
    if (from >= to) throw badRequest('"from" must be before "to".');
    return this.ask(correlationId, () =>
      this.notiflow.stats(new Date(from).toISOString(), new Date(to).toISOString(), correlationId),
    );
  }

  async listFailed({ page, limit }: NotificationsQuery, correlationId: string) {
    const failed = await this.ask(correlationId, () =>
      this.notiflow.listFailed(page, limit, correlationId),
    );
    return { ...failed, notifications: failed.notifications.map(presentForAdmin) };
  }

  async retry(id: string, correlationId: string) {
    const { notification } = await this.ask(
      correlationId,
      () => this.notiflow.retry(id, correlationId),
      {
        404: notFound('Notification not found.'),
        409: conflict('NOT_FAILED', 'This notification is not waiting for a retry.'),
      },
    );
    return presentForAdmin(notification);
  }

  /** `refusals`: the answers that are about this request. Every other failure is an outage. */
  private async ask<T>(
    correlationId: string,
    call: () => Promise<T>,
    refusals: Record<number, AppError> = {},
  ): Promise<T> {
    try {
      if (!this.notiflow.enabled) throw new NotiflowError(null, 'switched off');
      return await call();
    } catch (err) {
      if (!(err instanceof NotiflowError)) throw err;
      const refusal = err.status === null ? undefined : refusals[err.status];
      if (refusal) throw refusal;
      this.logger.warn(
        { event: 'notifications.unavailable', correlationId, reason: err.message },
        'Notification service did not answer',
      );
      throw new AppError(
        'NOTIFICATIONS_UNAVAILABLE',
        'Notifications are not available right now. Your bookings are not affected.',
      );
    }
  }
}
