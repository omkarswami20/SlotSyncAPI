import { Router, type RequestHandler } from 'express';
import { unauthorized } from '../../common/errors.ts';
import { requirePermission } from '../../common/middleware/permissions.ts';
import { applicationSchema } from './schemas.ts';
import type { ApplicationService } from './service.ts';

interface Deps {
  applications: ApplicationService;
  requireAuth: RequestHandler;
}

/** Customer-facing: apply to become a consultant and see my own applications. */
export function createConsultantApplicationRouter({ applications, requireAuth }: Deps): Router {
  const router = Router();

  router.post(
    '/',
    requireAuth,
    requirePermission('consultant_application:create'),
    async (req, res) => {
      if (!req.user) throw unauthorized();
      const input = applicationSchema.parse(req.body);
      res.status(201).json({ application: await applications.apply(req.user.id, input) });
    },
  );

  router.get(
    '/mine',
    requireAuth,
    requirePermission('consultant_application:read_own'),
    async (req, res) => {
      if (!req.user) throw unauthorized();
      res.json({ applications: await applications.listForUser(req.user.id) });
    },
  );

  return router;
}
