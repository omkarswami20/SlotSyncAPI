import type { RequestHandler } from 'express';
import { forbidden, unauthorized } from '../lib/errors.ts';
import type { AuthService } from '../modules/auth/service.ts';

export const SESSION_COOKIE = 'sid';

export function createAuthMiddleware(auth: AuthService): { requireAuth: RequestHandler } {
  const requireAuth: RequestHandler = async (req, _res, next) => {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (!token) return next(unauthorized());

    const session = await auth.resolveSession(token);
    if (!session) return next(unauthorized('Session expired. Please log in again.'));
    if (session.user.status === 'suspended') {
      return next(forbidden('This account is suspended.'));
    }
    req.user = session.user;
    req.sessionHash = session.hash;
    next();
  };
  return { requireAuth };
}
