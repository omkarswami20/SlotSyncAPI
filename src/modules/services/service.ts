import { randomUUID } from 'node:crypto';
import { conflict, notFound } from '../../common/errors.ts';
import type { ServiceRepository } from './repository.ts';

const MAX_ACTIVE_SERVICES = 20;

export function createOfferingService(repo: ServiceRepository) {
  return {
    async create(
      consultantId: string,
      input: { name: string; durationMinutes: number; priceInr: number },
    ) {
      if ((await repo.countActive(consultantId)) >= MAX_ACTIVE_SERVICES) {
        throw conflict(
          'TOO_MANY_SERVICES',
          `You can have at most ${MAX_ACTIVE_SERVICES} services.`,
        );
      }
      const id = randomUUID();
      await repo.create({ id, consultantId, ...input });
      return repo.findById(id);
    },

    listMine: (consultantId: string) => repo.listForConsultant(consultantId, false),

    async deactivate(consultantId: string, id: string) {
      if (!(await repo.deactivate(id, consultantId))) throw notFound('Service not found.');
    },

    catalog: () => repo.catalog(),

    /** For other modules: an active service, or null. */
    async findActive(id: string) {
      const found = await repo.findById(id);
      return found?.active ? found : null;
    },
  };
}
export type OfferingService = ReturnType<typeof createOfferingService>;
