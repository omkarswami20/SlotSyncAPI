import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { RepeatingJob } from '../../common/repeating-job.ts';
import { ENV, type Env } from '../../config/env.ts';
import { AppEvents } from '../../events/app-events.ts';
import { LOGGER } from '../../logging/logger.ts';
import { NotiflowClient, NotiflowError } from './notiflow.client.ts';
import { OutboxRepository, type OutboxRow } from './outbox.repository.ts';

const BATCH = 20;
const MAX_WAIT_MS = 60_000;

/**
 * Delivers the outbox in the background. The state is in the table, so after a restart it simply
 * continues. No transaction is open during an HTTP call, because SQLite has only one writer.
 */
@Injectable()
export class OutboxDispatcherJob extends RepeatingJob {
  constructor(
    private readonly outbox: OutboxRepository,
    private readonly notiflow: NotiflowClient,
    private readonly events: AppEvents,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    super(logger, { everyMs: env.OUTBOX_POLL_MS, failedEvent: 'outbox.round_failed' });
  }

  override onApplicationBootstrap(): void {
    if (this.notiflow.enabled) super.onApplicationBootstrap();
  }

  protected async run(): Promise<void> {
    for (;;) {
      const rows = await this.outbox.listDue(this.now(), BATCH);
      if (rows.length === 0) return;
      for (const row of rows) {
        if (this.stopped) return;
        // When the service is down, the other rows would only wait for the same timeout.
        if (!(await this.deliver(row))) return;
      }
    }
  }

  /** False if the service cannot take messages right now. */
  private async deliver(row: OutboxRow): Promise<boolean> {
    const { seq, kind, payload, idempotencyKey, correlationId, bookingId } = row;
    const attempts = row.attempts + 1;
    const ids = { correlationId, bookingId, kind, type: payload.type, attempts };

    if (row.expiresAt !== null && row.expiresAt <= this.now()) {
      await this.outbox.markDead(seq, 'expired');
      this.logger.error({ event: 'outbox.dead', ...ids, reason: 'expired' }, 'Message is too late');
      return true;
    }
    try {
      if (kind === 'send') await this.notiflow.send(payload, idempotencyKey, correlationId);
      else await this.notiflow.cancelScheduled(payload, correlationId);
    } catch (err) {
      if (!(err instanceof NotiflowError)) throw err;
      const reason = err.message;
      if (!err.isTemporary) {
        await this.outbox.markDead(seq, reason);
        this.logger.error({ event: 'outbox.dead', ...ids, reason }, 'Message was refused');
        return true;
      }
      const waitMs = Math.min(this.env.OUTBOX_RETRY_BASE_MS * 2 ** row.attempts, MAX_WAIT_MS);
      await this.outbox.markForRetry(seq, this.now() + waitMs, reason);
      this.logger.warn({ event: 'outbox.retry', ...ids, reason, waitMs }, 'Will try again');
      return false;
    }
    await this.outbox.markDelivered(seq);
    this.logger.info({ event: 'outbox.delivered', ...ids }, 'Message delivered');
    // A planned reminder is not in the inbox before its time.
    if (kind === 'send' && !payload.sendAt) {
      this.events.publish({ name: 'notifications', userIds: [String(payload.userRef)] });
    }
    return true;
  }
}
