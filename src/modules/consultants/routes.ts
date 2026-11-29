import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { conflict, unauthorized } from '../../lib/errors.ts';
import { requirePermission } from '../../middleware/permissions.ts';
import type { ApplicationRepository } from './repository.ts';
import { applicationSchema } from './schemas.ts';

interface Deps {
  applications: ApplicationRepository;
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
      const id = randomUUID();
      try {
        await applications.create({ id, userId: req.user.id, ...input });
      } catch (err) {
        // Partial unique index: only one pending application per user.
        if (err instanceof Error && /UNIQUE/i.test(err.message)) {
          throw conflict('APPLICATION_PENDING', 'You already have an application under review.');
        }
        throw err;
      }
      const created = await applications.findById(id);
      res.status(201).json({ application: created });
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
