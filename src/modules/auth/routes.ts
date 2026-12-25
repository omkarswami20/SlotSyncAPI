import { Router, type CookieOptions, type RequestHandler } from 'express';
import { unauthorized } from '../../common/errors.ts';
import { SESSION_COOKIE } from '../../common/middleware/auth.ts';
import { requirePermission } from '../../common/middleware/permissions.ts';
import {
  changePasswordSchema,
  loginSchema,
  registerConsultantSchema,
  registerSchema,
  updateProfileSchema,
} from './schemas.ts';
import type { AuthService } from './service.ts';

interface Deps {
  auth: AuthService;
  requireAuth: RequestHandler;
  limiters: { login: RequestHandler; register: RequestHandler };
  isProduction: boolean;
  sessionTtlMs: number;
  sameSite: 'lax' | 'strict' | 'none';
}

export function createAuthRouter({
  auth,
  requireAuth,
  limiters,
  isProduction,
  sessionTtlMs,
  sameSite,
}: Deps): Router {
  const router = Router();

  const cookieOptions: CookieOptions = {
    httpOnly: true,
    sameSite,
    // Browsers require Secure whenever SameSite=None.
    secure: isProduction || sameSite === 'none',
    path: '/',
    maxAge: sessionTtlMs,
  };

  router.post('/register', limiters.register, async (req, res) => {
    const input = registerSchema.parse(req.body);
    const session = await auth.register(input);
    res.cookie(SESSION_COOKIE, session.token, cookieOptions);
    res.status(201).json({ user: session.user });
  });

  router.post('/register-consultant', limiters.register, async (req, res) => {
    const input = registerConsultantSchema.parse(req.body);
    const session = await auth.registerConsultant(input);
    res.cookie(SESSION_COOKIE, session.token, cookieOptions);
    res.status(201).json({ user: session.user });
  });

  router.post('/login', limiters.login, async (req, res) => {
    const input = loginSchema.parse(req.body);
    const session = await auth.login(input);
    res.cookie(SESSION_COOKIE, session.token, cookieOptions);
    res.json({ user: session.user });
  });

  router.post('/logout', async (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (token) await auth.logout(token);
    res.clearCookie(SESSION_COOKIE, { ...cookieOptions, maxAge: undefined });
    res.status(204).end();
  });

  router.get('/me', requireAuth, requirePermission('me:read'), (req, res) => {
    if (!req.user) throw unauthorized();
    res.json({ user: req.user });
  });

  router.patch('/me', requireAuth, requirePermission('me:update'), async (req, res) => {
    if (!req.user) throw unauthorized();
    const { fullName } = updateProfileSchema.parse(req.body);
    await auth.updateProfile(req.user.id, fullName);
    res.json({ user: { ...req.user, fullName } });
  });

  router.post(
    '/change-password',
    requireAuth,
    requirePermission('password:change'),
    async (req, res) => {
      if (!req.user || !req.sessionHash) throw unauthorized();
      const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
      await auth.changePassword(req.user, req.sessionHash, currentPassword, newPassword);
      res.status(204).end();
    },
  );

  return router;
}
