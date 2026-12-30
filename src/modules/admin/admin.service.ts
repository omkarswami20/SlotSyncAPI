import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../common/errors.ts';
import { ConsultantsService } from '../consultants/consultants.service.ts';
import { UsersService } from '../users/users.service.ts';
import { AdminRepository } from './admin.repository.ts';
import type { ApplicationsQuery } from './admin.schemas.ts';

const SUSPENDED_REASON = 'This consultant is no longer available on SlotSync.';

@Injectable()
export class AdminService {
  constructor(
    private readonly users: UsersService,
    private readonly admin: AdminRepository,
    private readonly consultants: ConsultantsService,
  ) {}

  listUsers(page: number, limit: number) {
    return this.users.listPage(page, limit);
  }

  /** Blocks the account, signs it out and cancels the sessions it was going to give. */
  async suspend(actorId: string, targetId: string): Promise<void> {
    if (actorId === targetId) {
      throw conflict('CANNOT_SUSPEND_SELF', 'You cannot suspend your own account.');
    }
    const target = await this.users.findById(targetId);
    if (!target) throw notFound('User not found.');
    if (target.user.roles.includes('admin') && (await this.users.countActiveAdmins()) <= 1) {
      throw conflict('LAST_ADMIN', 'You cannot suspend the last active admin.');
    }
    await this.admin.suspend(targetId, actorId, SUSPENDED_REASON);
  }

  async unsuspend(targetId: string): Promise<void> {
    if (!(await this.users.setStatus(targetId, 'active'))) throw notFound('User not found.');
  }

  listApplications(status: ApplicationsQuery['status']) {
    return this.consultants.list(status);
  }

  approveApplication(adminId: string, applicationId: string): Promise<void> {
    return this.consultants.approve(adminId, applicationId);
  }

  rejectApplication(adminId: string, applicationId: string): Promise<void> {
    return this.consultants.reject(adminId, applicationId);
  }
}
