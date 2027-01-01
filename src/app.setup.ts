import type { NestApplicationOptions } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { originCheck } from './common/middleware/origin-check.ts';
import { requestId } from './common/middleware/request-id.ts';
import { requestLogger } from './common/middleware/request-logger.ts';
import { requestMetrics } from './common/middleware/request-metrics.ts';
import { requireJson } from './common/middleware/require-json.ts';
import { ENV, type Env } from './config/env.ts';
import { LOGGER } from './logging/logger.ts';
import { Metrics } from './metrics/metrics.ts';
import { setupDocs } from './openapi/setup-docs.ts';

export const appOptions: NestApplicationOptions = {
  bodyParser: false, // configureApp adds the JSON parser at the right place in the chain
  // Start-up errors are thrown to the caller and request errors reach AllExceptionsFilter, so
  // Nest's own logger would only repeat them in a second log format.
  logger: false,
  abortOnError: false,
};

/** Everything that runs before the routes. The order of these lines is the order of a request. */
export function configureApp(app: NestExpressApplication): void {
  const env = app.get<Env>(ENV);
  const isProduction = env.NODE_ENV === 'production';
  const corsOrigins = env.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  // Behind Render/other proxies: needed for correct client IPs, rate limits and secure cookies.
  if (isProduction) app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');

  app.use(requestId);
  app.use(requestLogger(app.get(LOGGER)));
  app.use(requestMetrics(app.get(Metrics)));
  // API docs come before the strict global helmet because Swagger UI needs a looser CSP.
  if (env.DOCS_ENABLED) setupDocs(app);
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
    app.enableCors({
      origin: corsOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'X-Account-Id', 'Idempotency-Key'],
      exposedHeaders: ['X-Request-Id', 'Retry-After', 'Idempotency-Replayed'],
      maxAge: 600,
    });
  }
  app.use('/api', requireJson);
  app.useBodyParser('json', { limit: '100kb' });
  app.use(cookieParser());
  app.use(
    '/api',
    originCheck(corsOrigins, { requireOriginWithCookie: env.COOKIE_SAMESITE === 'none' }),
  );
}
