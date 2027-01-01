import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { BookingOutbox } from './booking-outbox.service.ts';
import { NotificationsController } from './notifications.controller.ts';
import { NotificationsService } from './notifications.service.ts';
import { NotiflowClient } from './notiflow.client.ts';
import { OutboxDispatcherJob } from './outbox-dispatcher.job.ts';
import { OutboxRepository } from './outbox.repository.ts';

/** Writing messages with a booking, delivering them in the background, and reading them back. */
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    BookingOutbox,
    OutboxRepository,
    OutboxDispatcherJob,
    NotiflowClient,
    clockProvider,
  ],
  exports: [NotificationsService, BookingOutbox],
})
export class NotificationsModule {}
