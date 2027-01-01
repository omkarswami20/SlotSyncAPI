import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { RepeatingJob } from '../../common/repeating-job.ts';
import { LOGGER } from '../../logging/logger.ts';
import { AuthService } from './auth.service.ts';

const EVERY_HOUR_MS = 60 * 60 * 1000;

/** Housekeeping: expired sessions are otherwise only deleted when someone presents them. */
@Injectable()
export class SessionPruneJob extends RepeatingJob {
  constructor(
    private readonly auth: AuthService,
    @Inject(LOGGER) logger: Logger,
  ) {
    super(logger, { everyMs: EVERY_HOUR_MS, failedEvent: 'sessions.prune_failed' });
  }

  protected async run(): Promise<void> {
    const removed = await this.auth.pruneExpiredSessions();
    if (removed === 0) return;
    this.logger.info({ event: 'sessions.pruned', removed }, 'Pruned expired sessions');
  }
}
