import { Router, type RequestHandler } from 'express';
import { unauthorized } from '../../common/errors.ts';
import { requirePermission } from '../../common/middleware/permissions.ts';
import { bookingIdParam, createBookingSchema, slotsQuery } from './schemas.ts';
import type { Booking, BookingService } from './service.ts';

interface Deps {
  bookings: BookingService;
  requireAuth: RequestHandler;
}

const iso = (ms: number) => new Date(ms).toISOString();

const present = (b: Booking | null) =>
  b && {
    id: b.id,
    consultant: b.consultant,
    customer: b.customer,
    service: b.service,
    startAt: iso(b.startAt),
    endAt: iso(b.endAt),
    status: b.status,
    cancelledAt: b.cancelledAt === null ? null : iso(b.cancelledAt),
  };

export function createBookingsRouter({ bookings, requireAuth }: Deps): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/slots', requirePermission('catalog:read'), async (req, res) => {
    const query = slotsQuery.parse(req.query);
    const { timezone, slots } = await bookings.listSlots(query);
    res.json({
      timezone,
      slots: slots.map((s) => ({ startAt: iso(s.startAt), endAt: iso(s.endAt) })),
    });
  });

  router.post('/', requirePermission('booking:create'), async (req, res) => {
    if (!req.user) throw unauthorized();
    const input = createBookingSchema.parse(req.body);
    res.status(201).json({ booking: present(await bookings.book(req.user, input)) });
  });

  router.get('/', requirePermission('booking:read_own'), async (req, res) => {
    if (!req.user) throw unauthorized();
    res.json({ bookings: (await bookings.listMine(req.user.id)).map(present) });
  });

  router.post('/:id/cancel', requirePermission('booking:cancel'), async (req, res) => {
    if (!req.user) throw unauthorized();
    const { id } = bookingIdParam.parse(req.params);
    res.json({ booking: present(await bookings.cancel(req.user, id)) });
  });

  return router;
}
