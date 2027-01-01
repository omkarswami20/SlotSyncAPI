import { pino, stdTimeFunctions, type Logger } from 'pino';
import type { Env } from '../config/env.ts';

/** Injection token for the application logger. */
export const LOGGER = Symbol('LOGGER');

/**
 * One JSON object per line: `time`, `level`, `service`, `event`, and `correlationId` where a
 * request caused it. Development prints short coloured lines unless LOG_FORMAT=json.
 */
export function createLogger(env: Env): Logger {
  const format = env.LOG_FORMAT ?? (env.NODE_ENV === 'development' ? 'pretty' : 'json');
  return pino({
    base: { service: 'slotsync-api' },
    timestamp: stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    level: env.LOG_LEVEL,
    redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
    ...(format === 'pretty'
      ? {
          transport: {
            target: 'pino-pretty',
            // Dev: one line per request. Request details stay in the JSON logs used in production.
            options: { colorize: true, ignore: 'service,event,correlationId,req,res,responseTime' },
          },
        }
      : {}),
  });
}
