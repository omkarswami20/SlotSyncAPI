import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { DB, type Db } from '../../db/client.ts';
import { withTransaction, type Tx } from '../../db/transaction.ts';
import { LOGGER } from '../../logging/logger.ts';
import type { OutboxMessage } from './booking-messages.ts';
import { NotiflowClient } from './notiflow.client.ts';
import { idsOf, OutboxRepository } from './outbox.repository.ts';

/** Saves a change and the messages about it together. */
@Injectable()
export class MessageOutbox {
  constructor(
    private readonly outbox: OutboxRepository,
    private readonly notiflow: NotiflowClient,
    @Inject(DB) private readonly db: Db,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /**
   * Runs `change` and saves its messages in one transaction: both are stored, or neither is.
   * Nothing is sent here, so nobody waits for the notification service.
   */
  async commit<T extends { messages: OutboxMessage[] }>(
    correlationId: string,
    change: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    const done = await withTransaction(this.db, async (tx) => {
      const result = await change(tx);
      if (this.notiflow.enabled && result.messages.length > 0) {
        await this.outbox.insert(tx, result.messages, correlationId);
      }
      return result;
    });
    if (!this.notiflow.enabled) return done;
    for (const message of done.messages) {
      this.logger.info(
        { event: 'outbox.saved', correlationId, ...idsOf(message) },
        'Message saved',
      );
    }
    return done;
  }
}
