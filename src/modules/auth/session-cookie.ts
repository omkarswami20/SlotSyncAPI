import type { CookieOptions } from 'express';
import type { Env } from '../../config/env.ts';

export const SESSION_COOKIE = 'sid';

export const sessionTtlMs = (env: Env) => env.SESSION_TTL_HOURS * 60 * 60 * 1000;

export const sessionCookieOptions = (env: Env): CookieOptions => ({
  httpOnly: true,
  sameSite: env.COOKIE_SAMESITE,
  // Browsers require Secure whenever SameSite=None.
  secure: env.NODE_ENV === 'production' || env.COOKIE_SAMESITE === 'none',
  path: '/',
  maxAge: sessionTtlMs(env),
});
