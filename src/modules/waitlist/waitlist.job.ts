import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { RepeatingJob } from '../../common/repeating-job.ts';
import { ENV, type Env } from '../../config/env.ts';
import { AppEvents, type AppEvent } from '../../events/app-events.ts';
import { LOGGER } from '../../logging/logger.ts';
import { WaitlistOffers } from './waitlist-offers.service.ts';

const CHECK_ALL_EVERY_MS = 5 * 60_000;

/**
 * Runs as soon as somebody's calendar changes, and every few seconds to end offers that were not
 * taken. The state is in the table: after a restart the first round looks at the whole line.
 */
@Injectable()
export class WaitlistJob extends RepeatingJob {
  /** Whose calendar or line changed since the last round. */
  private changed = new Set<string>();
  private allCheckedAt = -Infinity;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly offers: WaitlistOffers,
    events: AppEvents,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(ENV) env: Env,
    @Inject(LOGGER) logger: Logger,
  ) {
    super(logger, { everyMs: env.WAITLIST_POLL_MS, failedEvent: 'waitlist.round_failed' });
    this.unsubscribe = events.subscribe((event) => this.note(event));
  }

  override async onModuleDestroy(): Promise<void> {
    this.unsubscribe();
    await super.onModuleDestroy();
  }

  protected async run(): Promise<void> {
    await this.offers.expire();
    const startedAt = this.now();
    const people = this.changed;
    this.changed = new Set();
    const all = startedAt - this.allCheckedAt >= CHECK_ALL_EVERY_MS;
    if (!all && people.size === 0) return;
    try {
      await this.offers.offerFreeSlots(all ? null : [...people]);
      if (all) this.allCheckedAt = startedAt;
    } catch (err) {
      for (const id of people) this.changed.add(id); // again in the next round
      throw err;
    }
  }

  private note(event: AppEvent): void {
    if (event.name === 'slots') this.changed.add(event.consultantId);
    else if (event.name === 'waitlist') for (const id of event.userIds) this.changed.add(id);
    else return;
    this.wake();
  }
}
