import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, RouterModule } from '@nestjs/core';
import { API_PREFIX } from './common/api-prefix.ts';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.ts';
import { PermissionsGuard } from './common/guards/permissions.guard.ts';
import { RateLimitGuard } from './common/guards/rate-limit.guard.ts';
import { PrivatePathsModule } from './common/private-paths.module.ts';
import { ConfigModule } from './config/config.module.ts';
import { DatabaseModule } from './db/database.module.ts';
import { EventsModule } from './events/events.module.ts';
import { LoggingModule } from './logging/logging.module.ts';
import { MetricsModule } from './metrics/metrics.module.ts';
import { AdminModule } from './modules/admin/admin.module.ts';
import { AiModule } from './modules/ai/ai.module.ts';
import { AuditModule } from './modules/audit/audit.module.ts';
import { AuthModule } from './modules/auth/auth.module.ts';
import { SessionAuthGuard } from './modules/auth/session-auth.guard.ts';
import { AvailabilityModule } from './modules/availability/availability.module.ts';
import { BookingsModule } from './modules/bookings/bookings.module.ts';
import { ConsultantsModule } from './modules/consultants/consultants.module.ts';
import { DirectoryModule } from './modules/directory/directory.module.ts';
import { EarningsModule } from './modules/earnings/earnings.module.ts';
import { HealthModule } from './modules/health/health.module.ts';
import { LiveModule } from './modules/live/live.module.ts';
import { NotificationsModule } from './modules/notifications/notifications.module.ts';
import { ReviewsModule } from './modules/reviews/reviews.module.ts';
import { ServicesModule } from './modules/services/services.module.ts';
import { UsersModule } from './modules/users/users.module.ts';
import { WaitlistModule } from './modules/waitlist/waitlist.module.ts';

const features = [
  UsersModule,
  AuthModule,
  ConsultantsModule,
  ServicesModule,
  DirectoryModule,
  AvailabilityModule,
  NotificationsModule,
  BookingsModule,
  WaitlistModule,
  ReviewsModule,
  EarningsModule,
  AdminModule,
  AiModule,
  AuditModule,
  LiveModule,
  PrivatePathsModule, // must stay last, see the module
];

@Module({
  imports: [
    ConfigModule,
    LoggingModule,
    DatabaseModule,
    EventsModule,
    MetricsModule,
    HealthModule,
    ...features,
    RouterModule.register([{ path: API_PREFIX, children: features }]),
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Guards run in this order: login (401), then rate limit (429), then permission (403).
    { provide: APP_GUARD, useClass: SessionAuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
