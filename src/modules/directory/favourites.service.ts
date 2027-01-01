import { Injectable } from '@nestjs/common';
import { badRequest } from '../../common/errors.ts';
import { DirectoryService } from './directory.service.ts';
import { FavouritesRepository } from './favourites.repository.ts';

/** Consultants a customer saved. Saving or removing twice is not an error. */
@Injectable()
export class FavouritesService {
  constructor(
    private readonly favourites: FavouritesRepository,
    private readonly directory: DirectoryService,
  ) {}

  has(customerId: string, consultantId: string) {
    return this.favourites.has(customerId, consultantId);
  }

  async add(customerId: string, consultantId: string) {
    if (customerId === consultantId) throw badRequest('You cannot save yourself.');
    await this.directory.requireListed(consultantId);
    await this.favourites.add(customerId, consultantId);
  }

  /** Also for a consultant who is hidden at the moment. */
  remove(customerId: string, consultantId: string) {
    return this.favourites.remove(customerId, consultantId);
  }
}
