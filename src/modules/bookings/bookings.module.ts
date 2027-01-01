import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { AvailabilityModule } from '../availability/availability.module.ts';
import { NotificationsModule } from '../notifications/notifications.module.ts';
import { ServicesModule } from '../services/services.module.ts';
import { UsersModule } from '../users/users.module.ts';
import { BookOnceService } from './book-once.service.ts';
import { BookingKeysPruneJob } from './booking-keys-prune.job.ts';
import { BookingKeysRepository } from './booking-keys.repository.ts';
import { BookingsController } from './bookings.controller.ts';
import { BookingsRepository } from './bookings.repository.ts';
import { BookingsService } from './bookings.service.ts';
import { CalendarController } from './calendar.controller.ts';
import { SessionDetailsController } from './session-details.controller.ts';
import { SessionDetailsService } from './session-details.service.ts';
import { SlotFinder } from './slot-finder.service.ts';

@Module({
  imports: [ServicesModule, AvailabilityModule, UsersModule, NotificationsModule],
  controllers: [BookingsController, CalendarController, SessionDetailsController],
  providers: [
    BookingsService,
    BookingsRepository,
    BookOnceService,
    BookingKeysRepository,
    BookingKeysPruneJob,
    SlotFinder,
    SessionDetailsService,
    clockProvider,
  ],
  exports: [BookingsService, SlotFinder],
})
export class BookingsModule {}
