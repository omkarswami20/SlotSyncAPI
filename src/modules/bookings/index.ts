import type { AppModule } from '../../core/plugin.ts';
import { createBookingRepository } from './repository.ts';
import { createBookingsRouter } from './routes.ts';
import { createBookingService } from './service.ts';

/** Browse free slots, book, list and cancel. The double-booking guard lives in the database. */
export const bookingsModule: AppModule = {
  name: 'bookings',
  path: '/bookings',
  setup(ctx) {
    const bookings = createBookingService({
      bookings: createBookingRepository(ctx.db),
      services: ctx.use('services'),
      availability: ctx.use('availability'),
      users: ctx.use('users'),
      commissionPercent: ctx.env.PLATFORM_COMMISSION_PERCENT,
    });
    return createBookingsRouter({ bookings, requireAuth: ctx.use('requireAuth') });
  },
};
