import { Router, type RequestHandler } from 'express';
import { unauthorized } from '../../lib/errors.ts';
import { requirePermission } from '../../middleware/permissions.ts';
import type { ApplicationRepository } from '../consultants/repository.ts';
import type { UserRepository } from '../users/repository.ts';
import { applicationsQuery, idParam, listUsersQuery } from './schemas.ts';
import type { AdminService } from './service.ts';

interface Deps {
  admin: AdminService;
  users: UserRepository;
  applications: ApplicationRepository;
  requireAuth: RequestHandler;
}

export function createAdminRouter({ admin, users, applications, requireAuth }: Deps): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/users', requirePermission('users:list'), async (req, res) => {
    const { page, limit } = listUsersQuery.parse(req.query);
    const { users: rows, total } = await users.list(limit, (page - 1) * limit);
    res.json({ users: rows, page, limit, total });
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
      res.json({ applications: await applications.list(status) });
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
