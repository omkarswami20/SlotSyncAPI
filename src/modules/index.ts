import type { AppModule } from '../core/plugin.ts';
import { availabilityModule } from './availability/index.ts';
import { bookingsModule } from './bookings/index.ts';
import { adminModule } from './admin/index.ts';
import { aiModule } from './ai/index.ts';
import { authModule } from './auth/index.ts';
import { consultantsModule } from './consultants/index.ts';
import { servicesModule } from './services/index.ts';
import { usersModule } from './users/index.ts';

/** Every feature module, in setup order: a module must come after the ones it uses. */
export const modules: AppModule[] = [
  usersModule,
  authModule,
  consultantsModule,
  servicesModule,
  availabilityModule,
  bookingsModule,
  adminModule,
  aiModule,
];
