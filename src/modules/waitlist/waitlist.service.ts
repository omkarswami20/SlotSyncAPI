import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { AppError, badRequest, conflict, notFound } from '../../common/errors.ts';
import { addDays, parseLocalDate, startOfDay } from '../../common/time.ts';
import { AppEvents } from '../../events/app-events.ts';
import { SlotFinder } from '../bookings/slot-finder.service.ts';
import { WaitlistOffers } from './waitlist-offers.service.ts';
import { WaitlistRepository } from './waitlist.repository.ts';
import type { JoinInput, WaitlistQuery } from './waitlist.schemas.ts';

const MAX_ENTRIES = 10;

/** Waiting for a day that is full. Taking an offer is a normal booking, see BookingsService. */
@Injectable()
export class WaitlistService {
  constructor(
    private readonly waitlist: WaitlistRepository,
    private readonly offers: WaitlistOffers,
    private readonly slots: SlotFinder,
    private readonly events: AppEvents,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  async join(customerId: string, input: JoinInput) {
    const service = await this.slots.requireBookable(input.serviceId);
    const { consultantId, durationMinutes } = service;
    if (consultantId === customerId) {
      throw conflict('CANNOT_BOOK_SELF', 'You cannot book your own service.');
    }
    const date = parseLocalDate(input.date);
    if (!date) throw badRequest('The date must be YYYY-MM-DD.');
    const search = { consultantId, customerId, durationMinutes };
    const { timezone, allowed, free } = await this.slots.find(search, date, date);
    if (!timezone || allowed.length === 0) {
      throw new AppError('DAY_NOT_BOOKABLE', 'No sessions can be booked on that day.');
    }
    if (free.length > 0) {
      throw conflict('SLOTS_AVAILABLE', 'There are free times on that day. Please book one.');
    }

    await this.offers.expire(); // an offer that ran out must not count as waiting
    if ((await this.waitlist.countLive(customerId)) >= MAX_ENTRIES) {
      throw conflict('TOO_MANY_WAITLISTS', `You can wait for at most ${MAX_ENTRIES} days.`);
    }
    const id = randomUUID();
    const entry = {
      id,
      customerId,
      consultantId,
      serviceId: service.id,
      date: input.date,
      timezone,
      fromAt: startOfDay(date, timezone),
      toAt: startOfDay(addDays(date, 1), timezone),
    };
    try {
      await this.waitlist.add(entry, this.now());
    } catch (err) {
      if (err instanceof Error && /UNIQUE/i.test(err.message)) {
        throw conflict('ALREADY_WAITING', 'You are already waiting for that day.');
      }
      throw err;
    }
    // Also makes the job look, in case a time became free since the check above.
    this.events.publish({ name: 'waitlist', userIds: [customerId] });
    return this.waitlist.findById(id);
  }

  async listMine(customerId: string, { page, limit }: WaitlistQuery) {
    const offset = (page - 1) * limit;
    const found = await this.waitlist.listForCustomer(customerId, this.now(), limit, offset);
    return { ...found, page, limit };
  }

  /** Stops waiting, or refuses the offer. */
  async leave(customerId: string, id: string): Promise<void> {
    const consultantId = await this.waitlist.leave(id, customerId);
    if (!consultantId) throw notFound('You are not waiting for that.');
    this.events.publish({ name: 'waitlist', userIds: [customerId] });
    this.events.publish({ name: 'slots', consultantId });
  }

  /** An offer is over at its moment, also before the job has noted it. */
  isOver(offer: { expiresAt: number } | null): boolean {
    return offer !== null && offer.expiresAt <= this.now();
  }
}
