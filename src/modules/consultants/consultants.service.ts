import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { conflict, notFound } from '../../common/errors.ts';
import { ConsultantsRepository, type ApplicationStatus } from './consultants.repository.ts';
import type { ApplicationInput } from './consultants.schemas.ts';

/** Applications to become a consultant, and their review. */
@Injectable()
export class ConsultantsService {
  constructor(private readonly applications: ConsultantsRepository) {}

  async apply(userId: string, input: ApplicationInput) {
    const id = randomUUID();
    try {
      await this.applications.create({ id, userId, ...input });
    } catch (err) {
      // Partial unique index: only one pending application per user.
      if (err instanceof Error && /UNIQUE/i.test(err.message)) {
        throw conflict('APPLICATION_PENDING', 'You already have an application under review.');
      }
      throw err;
    }
    return this.applications.findById(id);
  }

  listForUser(userId: string) {
    return this.applications.listForUser(userId);
  }

  list(status?: ApplicationStatus) {
    return this.applications.list(status);
  }

  async approve(reviewerId: string, id: string): Promise<void> {
    const application = await this.requireApplication(id);
    if (!(await this.applications.approve(id, application.userId, reviewerId))) {
      throw conflict('ALREADY_REVIEWED', 'This application was already reviewed.');
    }
  }

  async reject(reviewerId: string, id: string): Promise<void> {
    await this.requireApplication(id);
    if (!(await this.applications.reject(id, reviewerId))) {
      throw conflict('ALREADY_REVIEWED', 'This application was already reviewed.');
    }
  }

  private async requireApplication(id: string) {
    const application = await this.applications.findById(id);
    if (!application) throw notFound('Application not found.');
    return application;
  }
}
