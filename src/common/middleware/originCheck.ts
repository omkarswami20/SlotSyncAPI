import type { RequestHandler } from 'express';
import { forbidden } from '../errors.ts';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in depth (on top of SameSite=Lax cookies): a state-changing request that
 * carries an Origin header must come from this server's own origin or an allow-listed one.
 * In SameSite=None mode, a request that carries a cookie must also carry an Origin header.
 */
export function originCheck(
  allowedOrigins: string[],
  opts: { requireOriginWithCookie?: boolean } = {},
): RequestHandler {
  return (req, _res, next) => {
    if (SAFE.has(req.method)) return next();
    const origin = req.get('origin');
    if (!origin) {
      // With SameSite=None the cookie is sent cross-site, so Origin is the only CSRF defence.
      // Browsers always send Origin on cross-site unsafe requests; a cookie without one is suspect.
      if (opts.requireOriginWithCookie && req.get('cookie')) {
        return next(forbidden('Origin header required.'));
      }
      return next(); // non-browser clients without a session cookie (curl, tests)
    }
    let host: string;
    try {
      host = new URL(origin).host;
    } catch {
      return next(forbidden('Bad Origin header.'));
    }
    if (host === req.get('host') || allowedOrigins.includes(origin)) return next();
    next(forbidden('Cross-origin request blocked.'));
  };
}
