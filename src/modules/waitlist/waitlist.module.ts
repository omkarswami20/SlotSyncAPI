import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { BookingsModule } from '../bookings/bookings.module.ts';
import { NotificationsModule } from '../notifications/notifications.module.ts';
import { WaitlistOffers } from './waitlist-offers.service.ts';
import { WaitlistController } from './waitlist.controller.ts';
import { WaitlistJob } from './waitlist.job.ts';
import { WaitlistRepository } from './waitlist.repository.ts';
import { WaitlistService } from './waitlist.service.ts';

/** Waiting for a full day, and offering times that become free. */
@Module({
  imports: [BookingsModule, NotificationsModule],
  controllers: [WaitlistController],
  providers: [WaitlistService, WaitlistOffers, WaitlistRepository, WaitlistJob, clockProvider],
})
export class WaitlistModule {}
