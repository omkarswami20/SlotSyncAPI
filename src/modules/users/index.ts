import type { AppModule } from '../../core/plugin.ts';
import { createUserRepository } from './repository.ts';
import { createUserService, type UserService } from './service.ts';

declare module '../../core/plugin.ts' {
  interface Services {
    users: UserService;
  }
}

/** Provides the user service to other modules. No routes of its own. */
export const usersModule: AppModule = {
  name: 'users',
  setup(ctx) {
    ctx.provide('users', createUserService(createUserRepository(ctx.db)));
  },
};
