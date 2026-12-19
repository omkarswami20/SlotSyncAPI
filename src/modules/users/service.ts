import type { Role } from '../../common/types.ts';
import type { UserRepository } from './repository.ts';

/** What other modules may do with users. They never touch the repository directly. */
export function createUserService(repo: UserRepository) {
  return {
    findByEmail: repo.findByEmail,
    findById: repo.findById,
    updateName: repo.updateName,
    updatePasswordHash: repo.updatePasswordHash,
    setStatus: repo.setStatus,
    countActiveAdmins: repo.countActiveAdmins,
    addRole: (id: string, role: Role) => repo.addRole(id, role),

    async listPage(page: number, limit: number) {
      const { users, total } = await repo.list(limit, (page - 1) * limit);
      return { users, page, limit, total };
    },
  };
}
export type UserService = ReturnType<typeof createUserService>;
