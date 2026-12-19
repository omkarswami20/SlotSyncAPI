import type { AppModule } from '../../core/plugin.ts';
import { createApplicationRepository } from './repository.ts';
import { createConsultantApplicationRouter } from './routes.ts';
import { createApplicationService, type ApplicationService } from './service.ts';

declare module '../../core/plugin.ts' {
  interface Services {
    applications: ApplicationService;
  }
}

export const consultantsModule: AppModule = {
  name: 'consultants',
  path: '/consultant-applications',
  setup(ctx) {
    const applications = createApplicationService(createApplicationRepository(ctx.db));
    ctx.provide('applications', applications);
    return createConsultantApplicationRouter({ applications, requireAuth: ctx.use('requireAuth') });
  },
};
