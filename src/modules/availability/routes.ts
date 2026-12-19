import { Router, type RequestHandler } from 'express';
import { unauthorized } from '../../common/errors.ts';
import { requirePermission } from '../../common/middleware/permissions.ts';
import { scheduleSchema } from './schemas.ts';
import type { AvailabilityService } from './service.ts';

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

interface Deps {
  availability: AvailabilityService;
  requireAuth: RequestHandler;
}

const present = (s: Awaited<ReturnType<AvailabilityService['getSchedule']>>) => ({
  timezone: s.timezone,
  rules: s.rules.map((r) => ({
    weekday: r.weekday,
    start: clock(r.startMinute),
    end: clock(r.endMinute),
  })),
});

export function createAvailabilityRouter({ availability, requireAuth }: Deps): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/mine', requirePermission('availability:manage'), async (req, res) => {
    if (!req.user) throw unauthorized();
    res.json(present(await availability.getSchedule(req.user.id)));
  });

  router.put('/mine', requirePermission('availability:manage'), async (req, res) => {
    if (!req.user) throw unauthorized();
    const input = scheduleSchema.parse(req.body);
    res.json(present(await availability.setSchedule(req.user.id, input)));
  });

  return router;
}
