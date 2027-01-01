import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { RepeatingJob } from '../../common/repeating-job.ts';
import { LOGGER } from '../../logging/logger.ts';
import { OutboxRepository } from './outbox.repository.ts';

const EVERY_HOUR_MS = 60 * 60_000;
export const KEEP_DELIVERED_MS = 30 * 24 * EVERY_HOUR_MS;

/** Delivered rows hold names, addresses and texts that nobody needs here any more. Dead rows stay. */
@Injectable()
export class OutboxPruneJob extends RepeatingJob {
  constructor(
    private readonly outbox: OutboxRepository,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    super(logger, { everyMs: EVERY_HOUR_MS, failedEvent: 'outbox.prune_failed' });
  }

  protected async run(): Promise<void> {
    const removed = await this.outbox.deleteDelivered(this.now() - KEEP_DELIVERED_MS);
    if (removed > 0) this.logger.info({ event: 'outbox.pruned', removed }, 'Old messages deleted');
  }
}
