import { Router, type RequestHandler } from 'express';
import { unauthorized } from '../../common/errors.ts';
import { requirePermission } from '../../common/middleware/permissions.ts';
import { parseRequestSchema } from './schemas.ts';
import type { AiService } from './service.ts';

interface Deps {
  ai: AiService;
  requireAuth: RequestHandler;
  limiter: RequestHandler;
}

export function createAiRouter({ ai, requireAuth, limiter }: Deps): Router {
  const router = Router();
  router.use(requireAuth);

  router.post(
    '/parse-booking-request',
    limiter,
    requirePermission('catalog:read'),
    async (req, res) => {
      if (!req.user) throw unauthorized();
      const input = parseRequestSchema.parse(req.body);
      res.json(await ai.parseBookingRequest(req.user, input));
    },
  );

  return router;
}
