import { rateLimit } from 'express-rate-limit';

function limiter(windowMs: number, limit: number, enabled: boolean) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => !enabled,
    message: {
      error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please try again later.' },
    },
  });
}

/** In-memory limiters (per server instance). Redis store is a later milestone. */
export function createLimiters(enabled: boolean) {
  return {
    login: limiter(15 * 60 * 1000, 10, enabled),
    register: limiter(60 * 60 * 1000, 20, enabled),
  };
}
