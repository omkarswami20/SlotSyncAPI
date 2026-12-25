import type { AppModule } from '../../core/plugin.ts';
import { createServiceRepository } from './repository.ts';
import { createServicesRouter } from './routes.ts';
import { createOfferingService, type OfferingService } from './service.ts';

declare module '../../core/plugin.ts' {
  interface Services {
    services: OfferingService;
  }
}

/** What a consultant sells: named services with a duration. Also the browsable catalog. */
export const servicesModule: AppModule = {
  name: 'services',
  path: '/services',
  setup(ctx) {
    const services = createOfferingService(createServiceRepository(ctx.db));
    ctx.provide('services', services);
    return createServicesRouter({
      services,
      requireAuth: ctx.use('requireAuth'),
      commissionPercent: ctx.env.PLATFORM_COMMISSION_PERCENT,
    });
  },
};
