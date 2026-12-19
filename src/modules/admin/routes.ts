import { Router, type RequestHandler } from 'express';
import { unauthorized } from '../../common/errors.ts';
import { requirePermission } from '../../common/middleware/permissions.ts';
import { applicationsQuery, idParam, listUsersQuery } from './schemas.ts';
import type { AdminService } from './service.ts';

interface Deps {
  admin: AdminService;
  requireAuth: RequestHandler;
}

export function createAdminRouter({ admin, requireAuth }: Deps): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/users', requirePermission('users:list'), async (req, res) => {
    const { page, limit } = listUsersQuery.parse(req.query);
    res.json(await admin.listUsers(page, limit));
  });

  router.post('/users/:id/suspend', requirePermission('users:suspend'), async (req, res) => {
    if (!req.user) throw unauthorized();
    const { id } = idParam.parse(req.params);
    await admin.suspend(req.user.id, id);
    res.status(204).end();
  });

  router.post('/users/:id/unsuspend', requirePermission('users:suspend'), async (req, res) => {
    const { id } = idParam.parse(req.params);
    await admin.unsuspend(id);
    res.status(204).end();
  });

  router.get(
    '/consultant-applications',
    requirePermission('consultant_application:review'),
    async (req, res) => {
      const { status } = applicationsQuery.parse(req.query);
      res.json({ applications: await admin.listApplications(status) });
    },
  );

  router.post(
    '/consultant-applications/:id/approve',
    requirePermission('consultant_application:review'),
    async (req, res) => {
      if (!req.user) throw unauthorized();
      const { id } = idParam.parse(req.params);
      await admin.approveApplication(req.user.id, id);
      res.status(204).end();
    },
  );

  router.post(
    '/consultant-applications/:id/reject',
    requirePermission('consultant_application:review'),
    async (req, res) => {
      if (!req.user) throw unauthorized();
      const { id } = idParam.parse(req.params);
      await admin.rejectApplication(req.user.id, id);
      res.status(204).end();
    },
  );

  return router;
}
