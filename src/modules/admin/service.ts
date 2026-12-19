import { conflict, notFound } from '../../common/errors.ts';
import type { ApplicationService, ApplicationStatus } from '../consultants/service.ts';
import type { AuthService } from '../auth/service.ts';
import type { UserService } from '../users/service.ts';

export function createAdminService(deps: {
  users: UserService;
  auth: AuthService;
  applications: ApplicationService;
}) {
  const { users, auth, applications } = deps;

  return {
    listUsers: (page: number, limit: number) => users.listPage(page, limit),
    listApplications: (status?: ApplicationStatus) => applications.list(status),

    async suspend(actorId: string, targetId: string) {
      if (actorId === targetId) {
        throw conflict('CANNOT_SUSPEND_SELF', 'You cannot suspend your own account.');
      }
      const target = await users.findById(targetId);
      if (!target) throw notFound('User not found.');
      if (target.user.roles.includes('admin') && (await users.countActiveAdmins()) <= 1) {
        throw conflict('LAST_ADMIN', 'You cannot suspend the last active admin.');
      }
      await users.setStatus(targetId, 'suspended');
      await auth.revokeAllSessions(targetId); // kick them out immediately
    },

    async unsuspend(targetId: string) {
      if (!(await users.setStatus(targetId, 'active'))) throw notFound('User not found.');
    },

    approveApplication: (adminId: string, applicationId: string) =>
      applications.approve(adminId, applicationId),
    rejectApplication: (adminId: string, applicationId: string) =>
      applications.reject(adminId, applicationId),
  };
}
export type AdminService = ReturnType<typeof createAdminService>;
