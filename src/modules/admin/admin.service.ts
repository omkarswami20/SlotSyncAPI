import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../common/errors.ts';
import { AuthService } from '../auth/auth.service.ts';
import { ConsultantsService } from '../consultants/consultants.service.ts';
import { UsersService } from '../users/users.service.ts';
import type { ApplicationsQuery } from './admin.schemas.ts';

@Injectable()
export class AdminService {
  constructor(
    private readonly users: UsersService,
    private readonly auth: AuthService,
    private readonly consultants: ConsultantsService,
  ) {}

  listUsers(page: number, limit: number) {
    return this.users.listPage(page, limit);
  }

  async suspend(actorId: string, targetId: string): Promise<void> {
    if (actorId === targetId) {
      throw conflict('CANNOT_SUSPEND_SELF', 'You cannot suspend your own account.');
    }
    const target = await this.users.findById(targetId);
    if (!target) throw notFound('User not found.');
    if (target.user.roles.includes('admin') && (await this.users.countActiveAdmins()) <= 1) {
      throw conflict('LAST_ADMIN', 'You cannot suspend the last active admin.');
    }
    await this.users.setStatus(targetId, 'suspended');
    await this.auth.revokeAllSessions(targetId); // kick them out immediately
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
