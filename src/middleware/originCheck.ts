import type { RequestHandler } from 'express';
import { forbidden } from '../lib/errors.ts';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in depth (on top of SameSite=Lax cookies): a state-changing request that
 * carries an Origin header must come from this server's own origin or an allow-listed one.
 */
export function originCheck(allowedOrigins: string[]): RequestHandler {
  return (req, _res, next) => {
    if (SAFE.has(req.method)) return next();
    const origin = req.get('origin');
    if (!origin) return next(); // non-browser clients (curl, tests) don't send Origin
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
