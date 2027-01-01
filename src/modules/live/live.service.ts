import { Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { forbidden, notFound } from '../../common/errors.ts';
import { can } from '../../common/permissions.ts';
import type { AuthUser } from '../../common/types.ts';
import { UsersService } from '../users/users.service.ts';
import { LiveStreams } from './live-streams.service.ts';

/** Decides who may listen to what. */
@Injectable()
export class LiveService {
  constructor(
    private readonly streams: LiveStreams,
    private readonly users: UsersService,
  ) {}

  async open(
    res: Response,
    user: AuthUser,
    sessionHash: string,
    consultantId?: string,
  ): Promise<void> {
    if (consultantId && consultantId !== user.id) await this.assertMayWatch(user, consultantId);
    this.streams.open(res, { userId: user.id, sessionHash, consultantId });
  }

  /** Only consultants: the id of a customer would otherwise show when that person books something. */
  private async assertMayWatch(user: AuthUser, consultantId: string): Promise<void> {
    if (!can(user.roles, 'catalog:read')) throw forbidden();
    const found = await this.users.findById(consultantId);
    if (found?.user.status !== 'active' || !found.user.roles.includes('consultant')) {
      throw notFound('Consultant not found.');
    }
  }
}
