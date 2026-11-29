import type { Db } from '../../db/client.ts';
import { withTransaction } from '../../db/transaction.ts';
import { conflict, notFound } from '../../lib/errors.ts';
import type { AuthRepository } from '../auth/repository.ts';
import type { ApplicationRepository } from '../consultants/repository.ts';
import type { UserRepository } from '../users/repository.ts';

export function createAdminService(deps: {
  db: Db;
  users: UserRepository;
  auth: AuthRepository;
  applications: ApplicationRepository;
}) {
  const { db, users, auth, applications } = deps;

  return {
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
      await auth.deleteUserSessions(targetId); // kick them out immediately
    },

    async unsuspend(targetId: string) {
      if (!(await users.setStatus(targetId, 'active'))) throw notFound('User not found.');
    },

    /** Approve = mark the application approved AND grant the role, atomically. */
    async approveApplication(adminId: string, applicationId: string) {
      const app = await applications.findById(applicationId);
      if (!app) throw notFound('Application not found.');

      await withTransaction(db, async (tx) => {
        const res = await tx.execute({
          sql: `UPDATE consultant_applications
                SET status = 'approved', reviewed_by = ?, reviewed_at = ?
                WHERE id = ? AND status = 'pending'`,
          args: [adminId, Date.now(), applicationId],
        });
        if (res.rowsAffected === 0) {
          throw conflict('ALREADY_REVIEWED', 'This application was already reviewed.');
        }
        await tx.execute({
          sql: "INSERT OR IGNORE INTO user_roles (user_id, role) VALUES (?, 'consultant')",
          args: [app.userId],
        });
      });
    },

    async rejectApplication(adminId: string, applicationId: string) {
      const res = await db.execute({
        sql: `UPDATE consultant_applications
              SET status = 'rejected', reviewed_by = ?, reviewed_at = ?
              WHERE id = ? AND status = 'pending'`,
        args: [adminId, Date.now(), applicationId],
      });
      if (res.rowsAffected === 0) {
        if (!(await applications.findById(applicationId))) throw notFound('Application not found.');
        throw conflict('ALREADY_REVIEWED', 'This application was already reviewed.');
      }
    },
  };
}
export type AdminService = ReturnType<typeof createAdminService>;
