import { Injectable } from '@nestjs/common';
import { notFound } from '../../common/errors.ts';
import { ConsultantsService } from '../consultants/consultants.service.ts';
import { ServicesService } from '../services/services.service.ts';
import { DirectoryRepository } from './directory.repository.ts';
import type { ProfileInput, SearchQuery } from './directory.schemas.ts';
import { SearchRepository } from './search.repository.ts';

/** What customers and visitors see of a consultant. Never contains an email address. */
@Injectable()
export class DirectoryService {
  constructor(
    private readonly directory: DirectoryRepository,
    private readonly results: SearchRepository,
    private readonly services: ServicesService,
    private readonly applications: ConsultantsService,
  ) {}

  async search(viewerId: string, query: SearchQuery) {
    const { consultants, total } = await this.results.search(viewerId, query);
    return { consultants, page: query.page, limit: query.limit, total };
  }

  async publicProfile(consultantId: string) {
    const consultant = await this.requireListed(consultantId);
    return { ...consultant, services: await this.services.listActive(consultantId) };
  }

  /** The consultant, if customers may see them. */
  async requireListed(consultantId: string) {
    const consultant = await this.directory.findListed(consultantId);
    if (!consultant) throw notFound('Consultant not found.');
    return consultant;
  }

  /** My own text, also while nobody can see it yet. */
  async ownProfile(userId: string) {
    const own = await this.directory.findOwnText(userId);
    if (own.headline !== null) return own;
    const approved = (await this.applications.listForUser(userId)).find(
      (a) => a.status === 'approved',
    );
    return { headline: approved?.headline ?? null, bio: approved?.bio ?? null };
  }

  async saveOwnProfile(userId: string, { headline, bio }: ProfileInput) {
    await this.directory.saveOwnText(userId, headline, bio);
    return this.ownProfile(userId);
  }
}
