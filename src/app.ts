import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { Env } from './config/env.ts';
import { loadModules, startJobs, type AppModule } from './core/plugin.ts';
import type { Db } from './db/client.ts';
import { createDocsRouter } from './openapi/router.ts';
import { createErrorHandler } from './common/middleware/errorHandler.ts';
import { notFoundHandler } from './common/middleware/notFound.ts';
import { originCheck } from './common/middleware/originCheck.ts';
import { createLimiters } from './common/middleware/rateLimit.ts';
import { requestId } from './common/middleware/requestId.ts';

/** Express rewrites req.url inside mounted routers; originalUrl keeps the full path for logs. */
const fullUrl = (req: { url?: string }) => (req as express.Request).originalUrl ?? req.url ?? '';

export interface AppDeps {
  db: Db;
  env: Env;
  logger: Logger;
  /** Feature plugins to set up and mount under /api/v1. */
  modules: AppModule[];
}

export interface CreatedApp {
  app: Express;
  /** Starts background jobs (session pruning, ...). Returns a function that stops them. */
  startJobs: () => () => void;
}

export function createApp({ db, env, logger, modules }: AppDeps): CreatedApp {
  const app = express();
  const isProduction = env.NODE_ENV === 'production';
  const corsOrigins = env.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  // Behind Render/other proxies: needed for correct client IPs, rate limits and secure cookies.
  if (isProduction) app.set('trust proxy', 1);
  app.disable('x-powered-by');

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
  app.use(
    '/api',
    originCheck(corsOrigins, { requireOriginWithCookie: env.COOKIE_SAMESITE === 'none' }),
  );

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
  const { mounted, jobs } = loadModules(modules, { db, env, logger, isProduction, limiters });
  for (const { path, router } of mounted) v1.use(path, router);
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
  return { app, startJobs: () => startJobs(jobs, logger) };
}
