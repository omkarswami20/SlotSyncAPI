import type { RequestHandler } from 'express';
import type { AppModule } from '../../core/plugin.ts';
import { createAuthMiddleware } from '../../common/middleware/auth.ts';
import { createAuthRepository } from './repository.ts';
import { createAuthRouter } from './routes.ts';
import { createAuthService, type AuthService } from './service.ts';

declare module '../../core/plugin.ts' {
  interface Services {
    auth: AuthService;
    requireAuth: RequestHandler;
  }
}

export const authModule: AppModule = {
  name: 'auth',
  path: '/auth',
  setup(ctx) {
    const users = ctx.use('users');
    const sessionTtlMs = ctx.env.SESSION_TTL_HOURS * 60 * 60 * 1000;
    const repository = createAuthRepository(ctx.db);
    const auth = createAuthService(repository, users, { sessionTtlMs });
    const { requireAuth } = createAuthMiddleware(auth);

    ctx.provide('auth', auth);
    ctx.provide('requireAuth', requireAuth);

    // Housekeeping: expired sessions are otherwise only deleted when someone presents them.
    ctx.job('prune-sessions', 60 * 60 * 1000, async () => {
      const removed = await auth.pruneExpiredSessions();
      if (removed > 0) ctx.logger.info({ removed }, 'Pruned expired sessions');
    });

    return createAuthRouter({
      auth,
      requireAuth,
      limiters: ctx.limiters,
      isProduction: ctx.isProduction,
      sessionTtlMs,
      sameSite: ctx.env.COOKIE_SAMESITE,
    });
  },
};
