import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { RepeatingJob } from '../../common/repeating-job.ts';
import { LOGGER } from '../../logging/logger.ts';
import { BookingKeysRepository } from './booking-keys.repository.ts';

const EVERY_HOUR_MS = 60 * 60 * 1000;

/** Housekeeping only: an expired key is ignored also while it is still in the table. */
@Injectable()
export class BookingKeysPruneJob extends RepeatingJob {
  constructor(
    private readonly keys: BookingKeysRepository,
    @Inject(LOGGER) logger: Logger,
  ) {
    super(logger, { everyMs: EVERY_HOUR_MS, failedEvent: 'booking_keys.prune_failed' });
  }

  protected async run(): Promise<void> {
    await this.keys.deleteExpired();
  }
}
