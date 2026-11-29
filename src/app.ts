import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { Env } from './config/env.ts';
import type { Db } from './db/client.ts';
import { createDocsRouter } from './docs/router.ts';
import { createAuthMiddleware } from './middleware/auth.ts';
import { createErrorHandler } from './middleware/errorHandler.ts';
import { notFoundHandler } from './middleware/notFound.ts';
import { originCheck } from './middleware/originCheck.ts';
import { createLimiters } from './middleware/rateLimit.ts';
import { requestId } from './middleware/requestId.ts';
import { createAdminRouter } from './modules/admin/routes.ts';
import { createAdminService } from './modules/admin/service.ts';
import { createAuthRepository } from './modules/auth/repository.ts';
import { createAuthRouter } from './modules/auth/routes.ts';
import { createAuthService } from './modules/auth/service.ts';
import { createApplicationRepository } from './modules/consultants/repository.ts';
import { createConsultantApplicationRouter } from './modules/consultants/routes.ts';
import { createUserRepository } from './modules/users/repository.ts';

/** Express rewrites req.url inside mounted routers; originalUrl keeps the full path for logs. */
const fullUrl = (req: { url?: string }) => (req as express.Request).originalUrl ?? req.url ?? '';

export interface AppDeps {
  db: Db;
  env: Env;
  logger: Logger;
}

export function createApp({ db, env, logger }: AppDeps): Express {
  const app = express();
  const isProduction = env.NODE_ENV === 'production';
  const corsOrigins = env.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  // Behind Render/other proxies: needed for correct client IPs, rate limits and secure cookies.
  if (isProduction) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Wiring (small manual dependency injection)
  const users = createUserRepository(db);
  const authRepo = createAuthRepository(db);
  const applications = createApplicationRepository(db);
  const sessionTtlMs = env.SESSION_TTL_HOURS * 60 * 60 * 1000;
  const authService = createAuthService(authRepo, users, { sessionTtlMs });
  const adminService = createAdminService({ db, users, auth: authRepo, applications });
  const { requireAuth } = createAuthMiddleware(authService);
  const limiters = createLimiters(env.NODE_ENV !== 'test');

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      // Skip health probes and the Swagger UI asset files, which would drown out real traffic.
      autoLogging: {
        ignore: (req) =>
          req.url === '/health' || /^\/docs\/.+\.(js|css|png|map)$/.test(req.url ?? ''),
      },
      // One short line per request: no headers (they are noisy and can hold cookies).
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: fullUrl(req) }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      customSuccessMessage: (req, res, ms) =>
        `${req.method} ${fullUrl(req)} ${res.statusCode} ${ms}ms`,
      customErrorMessage: (req, res) => `${req.method} ${fullUrl(req)} ${res.statusCode} failed`,
    }),
  );
  // API docs are mounted before the strict global helmet because Swagger UI needs a looser CSP.
  if (env.DOCS_ENABLED) app.use(createDocsRouter());
  app.use(
    helmet({
      // HSTS and https-upgrade only make sense (and are only safe) on a real HTTPS deployment.
      hsts: isProduction,
      // This server only returns JSON, so the strictest CSP is fine.
      contentSecurityPolicy: {
        useDefaults: true,
        directives: { 'upgrade-insecure-requests': isProduction ? [] : null },
      },
      // The separate frontend origin must be allowed to read API responses.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  // CORS: only the allow-listed frontend origins, with cookies (credentials) enabled.
  // "*" is deliberately impossible here: browsers reject it together with credentials.
  if (corsOrigins.length > 0) {
    app.use(
      cors({
        origin: corsOrigins,
        credentials: true,
        methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
        allowedHeaders: ['Content-Type'],
        exposedHeaders: ['X-Request-Id'],
        maxAge: 600,
      }),
    );
  }
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api', originCheck(corsOrigins));

  // Health and readiness
  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
  });
  app.get('/ready', async (_req, res) => {
    try {
      await db.execute('SELECT 1');
      res.status(200).json({ status: 'ready' });
    } catch (err) {
      logger.error({ err }, 'Readiness check failed');
      res.status(503).json({ status: 'unavailable' });
    }
  });

  // API
  const v1 = express.Router();
  v1.use(
    '/auth',
    createAuthRouter({
      auth: authService,
      users,
      requireAuth,
      limiters,
      isProduction,
      sessionTtlMs,
      sameSite: env.COOKIE_SAMESITE,
    }),
  );
  v1.use(
    '/consultant-applications',
    createConsultantApplicationRouter({ applications, requireAuth }),
  );
  v1.use('/admin', createAdminRouter({ admin: adminService, users, applications, requireAuth }));
  app.use('/api/v1', v1);
  app.use('/api', notFoundHandler);

  app.get('/', (_req, res) => {
    res.json({
      name: 'SlotSync API',
      version: 'v1',
      docs: env.DOCS_ENABLED ? '/docs' : null,
      openapi: env.DOCS_ENABLED ? '/openapi.json' : null,
      health: '/health',
    });
  });

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
