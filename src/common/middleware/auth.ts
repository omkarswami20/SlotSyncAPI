import type { RequestHandler } from 'express';
import { forbidden, unauthorized } from '../errors.ts';
import type { AuthUser } from '../types.ts';

export const SESSION_COOKIE = 'sid';

/** The only thing this middleware needs from the auth module (keeps common/ free of features). */
export interface SessionResolver {
  resolveSession(token: string): Promise<{ user: AuthUser; hash: string } | null>;
}

export function createAuthMiddleware(auth: SessionResolver): { requireAuth: RequestHandler } {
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
