import { pino, type Logger } from 'pino';
import type { Env } from '../config/env.ts';

/** Injection token for the application logger. */
export const LOGGER = Symbol('LOGGER');

export function createLogger(env: Env): Logger {
  return pino({
    level: env.LOG_LEVEL,
    redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
    ...(env.NODE_ENV === 'development'
      ? {
          transport: {
            target: 'pino-pretty',
            // Dev: one line per request. Request details stay in the JSON logs used in production.
            options: { colorize: true, ignore: 'pid,hostname,req,res,responseTime' },
          },
        }
      : {}),
  });
}
