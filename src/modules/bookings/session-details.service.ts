import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { forbidden } from '../../common/errors.ts';
import type { AuthUser } from '../../common/types.ts';
import { AppEvents } from '../../events/app-events.ts';
import { BookingsRepository } from './bookings.repository.ts';
import { BookingsService } from './bookings.service.ts';

/** The customer says what they want to talk about, the consultant where the session happens. */
@Injectable()
export class SessionDetailsService {
  constructor(
    private readonly bookings: BookingsService,
    private readonly repository: BookingsRepository,
    private readonly events: AppEvents,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  setAgenda(user: AuthUser, id: string, agenda: string | null) {
    return this.set(user, id, 'customer', { agenda });
  }

  setMeetingLink(user: AuthUser, id: string, meetingLink: string | null) {
    return this.set(user, id, 'consultant', { meetingLink });
  }

  private async set(
    user: AuthUser,
    id: string,
    side: 'customer' | 'consultant',
    change: { agenda: string | null } | { meetingLink: string | null },
  ) {
    const booking = await this.bookings.requireOwn(user, id);
    if (booking[side].id !== user.id) throw forbidden(`Only the ${side} can change this.`);
    if (!(await this.repository.setDetails(id, change, this.now()))) {
      throw forbidden('This session is over or cancelled, so its details cannot be changed.');
    }
    const userIds = [booking.customer.id, booking.consultant.id];
    this.events.publish({ name: 'bookings', userIds, bookingId: id });
    const { agenda, meetingLink } = await this.bookings.requireOwn(user, id);
    return { agenda, meetingLink };
  }
}
