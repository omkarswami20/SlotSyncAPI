import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { AvailabilityModule } from '../availability/availability.module.ts';
import { NotificationsModule } from '../notifications/notifications.module.ts';
import { ServicesModule } from '../services/services.module.ts';
import { UsersModule } from '../users/users.module.ts';
import { BookingsController } from './bookings.controller.ts';
import { BookingsRepository } from './bookings.repository.ts';
import { BookingsService } from './bookings.service.ts';
import { CalendarController } from './calendar.controller.ts';

@Module({
  imports: [ServicesModule, AvailabilityModule, UsersModule, NotificationsModule],
  controllers: [BookingsController, CalendarController],
  providers: [BookingsService, BookingsRepository, clockProvider],
  exports: [BookingsService],
})
export class BookingsModule {}
