import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { BookingOutbox } from './booking-outbox.service.ts';
import { MessageOutbox } from './message-outbox.service.ts';
import { NotificationsController } from './notifications.controller.ts';
import { NotificationsService } from './notifications.service.ts';
import { NotiflowClient } from './notiflow.client.ts';
import { OutboxDispatcherJob } from './outbox-dispatcher.job.ts';
import { OutboxMetrics } from './outbox-metrics.ts';
import { OutboxPruneJob } from './outbox-prune.job.ts';
import { OutboxRepository } from './outbox.repository.ts';

/** Writing messages with a change, delivering them in the background, and reading them back. */
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    BookingOutbox,
    MessageOutbox,
    OutboxRepository,
    OutboxDispatcherJob,
    OutboxPruneJob,
    OutboxMetrics,
    NotiflowClient,
    clockProvider,
  ],
  exports: [NotificationsService, BookingOutbox, MessageOutbox],
})
export class NotificationsModule {}
