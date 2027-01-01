import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Logger } from 'pino';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { ENV, type Env } from '../../config/env.ts';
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
export class OutboxDispatcherJob implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private round: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    private readonly outbox: OutboxRepository,
    private readonly notiflow: NotiflowClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onApplicationBootstrap(): void {
    if (this.notiflow.enabled) this.startRound();
  }

  /** Lets the current delivery finish, so that its result is saved before the database closes. */
  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.round;
  }

  /** The next round is planned only when this one is over, so two never run at once. */
  private startRound(): void {
    this.round = this.deliverDue()
      .catch((err: unknown) => {
        this.logger.error({ event: 'outbox.round_failed', err }, 'Outbox round failed');
      })
      .then(() => {
        if (this.stopped) return;
        this.timer = setTimeout(() => this.startRound(), this.env.OUTBOX_POLL_MS).unref();
      });
  }

  private async deliverDue(): Promise<void> {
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
    return true;
  }
}
