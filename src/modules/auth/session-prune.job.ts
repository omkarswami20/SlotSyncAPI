import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Logger } from 'pino';
import { LOGGER } from '../../logging/logger.ts';
import { AuthService } from './auth.service.ts';

const EVERY_HOUR_MS = 60 * 60 * 1000;

/** Housekeeping: expired sessions are otherwise only deleted when someone presents them. */
@Injectable()
export class SessionPruneJob implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly auth: AuthService,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** Not awaited: the server does not have to wait for it. */
  onApplicationBootstrap(): void {
    void this.run();
    this.timer = setInterval(() => void this.run(), EVERY_HOUR_MS).unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** A failure is logged and never crashes the server. */
  private async run(): Promise<void> {
    try {
      const removed = await this.auth.pruneExpiredSessions();
      if (removed > 0)
        this.logger.info({ event: 'sessions.pruned', removed }, 'Pruned expired sessions');
    } catch (err) {
      this.logger.error({ event: 'sessions.prune_failed', err }, 'Background job failed');
    }
  }
}
