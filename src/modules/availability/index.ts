import type { AppModule } from '../../core/plugin.ts';
import { createAvailabilityRepository } from './repository.ts';
import { createAvailabilityRouter } from './routes.ts';
import { createAvailabilityService, type AvailabilityService } from './service.ts';

declare module '../../core/plugin.ts' {
  interface Services {
    availability: AvailabilityService;
  }
}

/** A consultant's weekly working hours and time zone. */
export const availabilityModule: AppModule = {
  name: 'availability',
  path: '/availability',
  setup(ctx) {
    const availability = createAvailabilityService(createAvailabilityRepository(ctx.db));
    ctx.provide('availability', availability);
    return createAvailabilityRouter({ availability, requireAuth: ctx.use('requireAuth') });
  },
};
