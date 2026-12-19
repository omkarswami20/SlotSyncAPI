import { Router, type RequestHandler } from 'express';
import { unauthorized } from '../../common/errors.ts';
import { requirePermission } from '../../common/middleware/permissions.ts';
import { createServiceSchema, serviceIdParam } from './schemas.ts';
import type { OfferingService } from './service.ts';

interface Deps {
  services: OfferingService;
  requireAuth: RequestHandler;
}

export function createServicesRouter({ services, requireAuth }: Deps): Router {
  const router = Router();
  router.use(requireAuth);

  /** Browse: consultants that can be booked, with their services. */
  router.get('/catalog', requirePermission('catalog:read'), async (_req, res) => {
    res.json({ consultants: await services.catalog() });
  });

  router.get('/mine', requirePermission('service:manage'), async (req, res) => {
    if (!req.user) throw unauthorized();
    res.json({ services: await services.listMine(req.user.id) });
  });

  router.post('/', requirePermission('service:manage'), async (req, res) => {
    if (!req.user) throw unauthorized();
    const input = createServiceSchema.parse(req.body);
    res.status(201).json({ service: await services.create(req.user.id, input) });
  });

  router.delete('/:id', requirePermission('service:manage'), async (req, res) => {
    if (!req.user) throw unauthorized();
    const { id } = serviceIdParam.parse(req.params);
    await services.deactivate(req.user.id, id);
    res.status(204).end();
  });

  return router;
}
