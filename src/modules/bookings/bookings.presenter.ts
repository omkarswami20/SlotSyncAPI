import type { Booking, Slot } from './bookings.service.ts';

const iso = (ms: number) => new Date(ms).toISOString();

/** The platform's cut and the consultant's earnings are shown to the consultant only. */
export const presentBooking = (b: Booking, viewerId: string) => ({
  ...(b.consultant.id === viewerId
    ? {
        commissionInr: b.commissionPaise / 100,
        earningsInr: (b.pricePaise - b.commissionPaise) / 100,
      }
    : {}),
  priceInr: b.pricePaise / 100,
  id: b.id,
  consultant: b.consultant,
  customer: b.customer,
  service: b.service,
  startAt: iso(b.startAt),
  endAt: iso(b.endAt),
  consultantTimezone: b.consultantTimezone,
  customerTimezone: b.customerTimezone,
  status: b.status,
  cancelledAt: b.cancelledAt === null ? null : iso(b.cancelledAt),
  cancelledBy: b.cancelledBy,
  cancelReason: b.cancelReason,
  agenda: b.agenda,
  meetingLink: b.meetingLink,
  review: b.review && { ...b.review, createdAt: iso(b.review.createdAt) },
});

interface SlotList {
  timezone: string | null;
  slots: Slot[];
  bookableDates: string[];
}

export const presentSlots = ({ timezone, slots, bookableDates }: SlotList) => ({
  timezone,
  bookableDates,
  slots: slots.map((s) => ({ startAt: iso(s.startAt), endAt: iso(s.endAt) })),
});
