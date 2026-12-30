import { rateLimit } from 'express-rate-limit';
import { AppError } from './errors.ts';

function limiter(windowMs: number, limit: number, enabled: boolean, onlyFailures = false) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => !enabled,
    skipSuccessfulRequests: onlyFailures,
    handler: (_req, _res, next) =>
      next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please try again later.')),
  });
}

/** In-memory limiters (per server instance). Redis store is a later milestone. */
export function createLimiters(enabled: boolean) {
  return {
    // Only failed logins count: guessing stays limited, normal use is never locked out.
    login: limiter(15 * 60 * 1000, 10, enabled, true),
    // Every AI call costs quota at the provider.
    ai: limiter(15 * 60 * 1000, 30, enabled),
    register: limiter(60 * 60 * 1000, 20, enabled),
  };
}

export type Limiters = ReturnType<typeof createLimiters>;
export type LimiterName = keyof Limiters;
