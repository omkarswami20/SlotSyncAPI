import { Router, type RequestHandler } from 'express';
import { unauthorized } from '../../common/errors.ts';
import { requirePermission } from '../../common/middleware/permissions.ts';
import { createServiceSchema, serviceIdParam } from './schemas.ts';
import type { OfferingService } from './service.ts';

interface Deps {
  services: OfferingService;
  requireAuth: RequestHandler;
  commissionPercent: number;
}

export function createServicesRouter({ services, requireAuth, commissionPercent }: Deps): Router {
  const router = Router();
  router.use(requireAuth);

  /** Browse: consultants that can be booked, with their services. */
  router.get('/catalog', requirePermission('catalog:read'), async (_req, res) => {
    res.json({ consultants: await services.catalog() });
  });

  router.get('/mine', requirePermission('service:manage'), async (req, res) => {
    if (!req.user) throw unauthorized();
    // The rate is sent so the consultant's screen never has its own copy of it.
    res.json({ services: await services.listMine(req.user.id), commissionPercent });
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
