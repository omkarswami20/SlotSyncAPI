import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../common/errors.ts';
import { AppEvents } from '../../events/app-events.ts';
import { AuditService, type Actor } from '../audit/audit.service.ts';
import { ConsultantsService } from '../consultants/consultants.service.ts';
import { NotificationsService } from '../notifications/notifications.service.ts';
import { UsersService } from '../users/users.service.ts';
import { AdminRepository } from './admin.repository.ts';
import type { ApplicationsQuery, FailedNotificationsQuery, StatsQuery } from './admin.schemas.ts';

/** What the other person of a cancelled booking reads, by the side of the suspended one. */
const SUSPENDED_REASONS = {
  consultant: 'This consultant is no longer available on SlotSync.',
  customer: 'This customer is no longer on SlotSync.',
};

@Injectable()
export class AdminService {
  constructor(
    private readonly users: UsersService,
    private readonly admin: AdminRepository,
    private readonly consultants: ConsultantsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly events: AppEvents,
  ) {}

  listUsers(page: number, limit: number) {
    return this.users.listPage(page, limit);
  }

  /** Blocks the account, signs it out and cancels its future sessions, given and booked. */
  async suspend(actor: Actor, targetId: string): Promise<void> {
    if (actor.id === targetId) {
      throw conflict('CANNOT_SUSPEND_SELF', 'You cannot suspend your own account.');
    }
    const target = await this.users.findById(targetId);
    if (!target) throw notFound('User not found.');
    if (target.user.roles.includes('admin') && (await this.users.countActiveAdmins()) <= 1) {
      throw conflict('LAST_ADMIN', 'You cannot suspend the last active admin.');
    }
    await this.admin.suspend(targetId, actor, SUSPENDED_REASONS);
    this.events.publish({ name: 'sessions', userIds: [targetId] });
    this.events.publish({ name: 'slots', consultantId: targetId });
  }

  async unsuspend(actor: Actor, targetId: string): Promise<void> {
    if (!(await this.users.findById(targetId))) throw notFound('User not found.');
    await this.admin.unsuspend(targetId, actor);
  }

  listApplications(status: ApplicationsQuery['status']) {
    return this.consultants.list(status);
  }

  approveApplication(actor: Actor, applicationId: string): Promise<void> {
    return this.consultants.approve(actor, applicationId);
  }

  rejectApplication(actor: Actor, applicationId: string, reason: string | null): Promise<void> {
    return this.consultants.reject(actor, applicationId, reason);
  }

  listFailedNotifications(query: FailedNotificationsQuery, requestId: string) {
    return this.notifications.listFailed(query, requestId);
  }

  notificationStats(query: StatsQuery, requestId: string) {
    return this.notifications.stats(query, requestId);
  }

  async retryNotification(actor: Actor, id: string) {
    const notification = await this.notifications.retry(id, actor.requestId);
    await this.audit.recordAfterwards(actor, {
      action: 'email.retried',
      targetId: id,
      userId: null, // the other system tells us the booking, not the person
    });
    return notification;
  }
}
