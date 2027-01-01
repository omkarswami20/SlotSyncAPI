import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { AppError } from './errors.ts';

const MINUTE = 60_000;

interface LimiterOptions {
  windowMs: number;
  limit: number;
  /** Who is counted. The default is the client IP. */
  key?: (req: Request) => string;
  /** Count failed requests only: guessing stays limited, normal use is never locked out. */
  onlyFailures?: boolean;
}

const clientIp = (req: Request) => ipKeyGenerator(req.ip ?? 'unknown');

/** The account somebody tries to log in to. The body is not validated yet at this point. */
const account = (req: Request) => {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? email.trim().toLowerCase().slice(0, 254) : '';
};

/** In-memory limiters (per server instance). Redis store is a later milestone. */
export function createLimiters(enabled: boolean) {
  const limiter = ({ windowMs, limit, key = clientIp, onlyFailures = false }: LimiterOptions) =>
    rateLimit({
      windowMs,
      limit,
      keyGenerator: key,
      standardHeaders: 'draft-7', // also sends Retry-After with a 429
      legacyHeaders: false,
      skip: () => !enabled,
      skipSuccessfulRequests: onlyFailures,
      handler: (_req, _res, next) =>
        next(new AppError('RATE_LIMITED', 'Too many attempts. Please try again later.')),
    });

  return {
    /**
     * Three nets, because one per IP alone lets a single person lock out everybody behind the same
     * proxy, office or mobile network.
     */
    login: [
      limiter({
        windowMs: 15 * MINUTE,
        limit: 10,
        key: (req) => `${clientIp(req)}|${account(req)}`,
        onlyFailures: true,
      }),
      // Guessing one account from many addresses.
      limiter({ windowMs: 15 * MINUTE, limit: 50, key: account, onlyFailures: true }),
      // Trying many accounts from one address.
      limiter({ windowMs: 15 * MINUTE, limit: 100, onlyFailures: true }),
    ],
    // Every AI call costs quota at the provider, so it is counted per person, not per address.
    ai: [
      limiter({
        windowMs: 15 * MINUTE,
        limit: 30,
        key: (req) => req.user?.id ?? clientIp(req),
      }),
    ],
    // Each request becomes a call to another service. Generous: an open page asks twice a minute.
    notifications: [
      limiter({ windowMs: MINUTE, limit: 120, key: (req) => req.user?.id ?? clientIp(req) }),
    ],
    // A browser opens its live connection again after every interruption.
    live: [limiter({ windowMs: MINUTE, limit: 60, key: (req) => req.user?.id ?? clientIp(req) })],
    // No login needed, so nothing else slows down a script that copies every profile.
    publicPages: [limiter({ windowMs: MINUTE, limit: 120 })],
    register: [limiter({ windowMs: 60 * MINUTE, limit: 20 })],
  } satisfies Record<string, RequestHandler[]>;
}

export type Limiters = ReturnType<typeof createLimiters>;
export type LimiterName = keyof Limiters;
