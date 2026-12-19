import type { AppModule } from '../../core/plugin.ts';
import { createAdminRouter } from './routes.ts';
import { createAdminService } from './service.ts';

export const adminModule: AppModule = {
  name: 'admin',
  path: '/admin',
  setup(ctx) {
    const admin = createAdminService({
      users: ctx.use('users'),
      auth: ctx.use('auth'),
      applications: ctx.use('applications'),
    });
    return createAdminRouter({ admin, requireAuth: ctx.use('requireAuth') });
  },
};
