import type { Request } from 'express';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';

/** Express rewrites req.url inside mounted routers; originalUrl keeps the full path for logs. */
const fullUrl = (req: { url?: string }) => (req as Request).originalUrl ?? req.url ?? '';

/** One log line per request. Must run after requestId. */
export const requestLogger = (logger: Logger) =>
  pinoHttp({
    logger,
    genReqId: (req) => (req as Request).requestId,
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
  });
