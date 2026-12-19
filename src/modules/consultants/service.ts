import { randomUUID } from 'node:crypto';
import { conflict, notFound } from '../../common/errors.ts';
import type { ApplicationRepository, ApplicationStatus } from './repository.ts';

export type { ApplicationStatus };

export function createApplicationService(repo: ApplicationRepository) {
  async function requireApplication(id: string) {
    const application = await repo.findById(id);
    if (!application) throw notFound('Application not found.');
    return application;
  }

  return {
    async apply(userId: string, input: { headline: string; bio: string }) {
      const id = randomUUID();
      try {
        await repo.create({ id, userId, ...input });
      } catch (err) {
        // Partial unique index: only one pending application per user.
        if (err instanceof Error && /UNIQUE/i.test(err.message)) {
          throw conflict('APPLICATION_PENDING', 'You already have an application under review.');
        }
        throw err;
      }
      return repo.findById(id);
    },

    listForUser: (userId: string) => repo.listForUser(userId),
    list: (status?: ApplicationStatus) => repo.list(status),

    async approve(reviewerId: string, id: string) {
      const application = await requireApplication(id);
      if (!(await repo.approve(id, application.userId, reviewerId))) {
        throw conflict('ALREADY_REVIEWED', 'This application was already reviewed.');
      }
    },

    async reject(reviewerId: string, id: string) {
      await requireApplication(id);
      if (!(await repo.reject(id, reviewerId))) {
        throw conflict('ALREADY_REVIEWED', 'This application was already reviewed.');
      }
    },
  };
}
export type ApplicationService = ReturnType<typeof createApplicationService>;
