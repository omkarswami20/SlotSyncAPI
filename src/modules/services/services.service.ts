import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../common/errors.ts';
import { AppEvents } from '../../events/app-events.ts';
import { ServicesRepository } from './services.repository.ts';
import type { CreateServiceInput, UpdateServiceInput } from './services.schemas.ts';

/** For modules that join services into their own queries. */
export { toOffering, type Offering } from './services.repository.ts';

const MAX_ACTIVE_SERVICES = 20;

/** What a consultant sells: named services with a duration and a fee. Also the catalog. */
@Injectable()
export class ServicesService {
  constructor(
    private readonly services: ServicesRepository,
    private readonly events: AppEvents,
  ) {}

  async create(consultantId: string, input: CreateServiceInput) {
    if ((await this.services.countActive(consultantId)) >= MAX_ACTIVE_SERVICES) {
      throw conflict('TOO_MANY_SERVICES', `You can have at most ${MAX_ACTIVE_SERVICES} services.`);
    }
    const id = randomUUID();
    await this.services.create({ id, consultantId, ...input });
    return this.services.findById(id);
  }

  listMine(consultantId: string) {
    return this.services.listForConsultant(consultantId);
  }

  /** For new bookings. A booked session keeps its length and its fee. */
  async update(consultantId: string, id: string, input: UpdateServiceInput) {
    const service = await this.services.update(id, consultantId, input);
    if (!service) throw notFound('Service not found.');
    this.events.publish({ name: 'slots', consultantId });
    return service;
  }

  async deactivate(consultantId: string, id: string): Promise<void> {
    if (!(await this.services.deactivate(id, consultantId))) throw notFound('Service not found.');
    this.events.publish({ name: 'slots', consultantId });
  }

  async listActive(consultantId: string) {
    return (await this.services.listForConsultant(consultantId)).filter((s) => s.active);
  }

  catalog() {
    return this.services.catalog();
  }

  /** For other modules: an active service, or null. */
  async findActive(id: string) {
    const found = await this.services.findById(id);
    return found?.active ? found : null;
  }
}
