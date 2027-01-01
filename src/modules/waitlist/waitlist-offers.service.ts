import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { formatInZone, parseLocalDate } from '../../common/time.ts';
import { AppEvents } from '../../events/app-events.ts';
import { LOGGER } from '../../logging/logger.ts';
import type { Slot } from '../availability/slots.ts';
import { SlotFinder } from '../bookings/slot-finder.service.ts';
import { sendMessage } from '../notifications/booking-messages.ts';
import { MessageOutbox } from '../notifications/message-outbox.service.ts';
import { WaitlistRepository, type WaitlistEntry } from './waitlist.repository.ts';

const MINUTE_MS = 60_000;
export const HOLD_MINUTES = 15;
const HOLD_MS = HOLD_MINUTES * MINUTE_MS;

/** Gives free times to the people who wait for them. */
@Injectable()
export class WaitlistOffers {
  constructor(
    private readonly waitlist: WaitlistRepository,
    private readonly slots: SlotFinder,
    private readonly messages: MessageOutbox,
    private readonly events: AppEvents,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** The database ignores an expired hold anyway. This tells people and makes room in the line. */
  async expire(): Promise<void> {
    for (const { customerId, consultantId } of await this.waitlist.expire(this.now())) {
      this.events.publish({ name: 'waitlist', userIds: [customerId] });
      this.events.publish({ name: 'slots', consultantId });
    }
  }

  /** In the order of the line. `people`: only entries of or with one of them, null for all. */
  async offerFreeSlots(people: string[] | null): Promise<void> {
    for (const entry of await this.waitlist.listWaiting(people)) {
      const slot = await this.firstFreeSlot(entry);
      if (slot) await this.offer(entry, slot);
    }
  }

  private async firstFreeSlot(entry: WaitlistEntry): Promise<Slot | undefined> {
    const date = parseLocalDate(entry.date)!;
    const { consultantId, customerId, service } = entry;
    const search = { consultantId, customerId, durationMinutes: service.durationMinutes };
    const { free, minNoticeMinutes } = await this.slots.find(search, date, date);
    // Still bookable in the last second of the hold.
    const earliest = this.now() + minNoticeMinutes * MINUTE_MS + HOLD_MS;
    return free.find(
      (s) => s.startAt >= earliest && s.startAt >= entry.fromAt && s.startAt < entry.toAt,
    );
  }

  private async offer(entry: WaitlistEntry, slot: Slot): Promise<void> {
    const correlationId = randomUUID();
    const expiresAt = this.now() + HOLD_MS;
    try {
      const { offered } = await this.messages.commit(correlationId, async (tx) => {
        const offered = await this.waitlist.offer(tx, entry.id, { ...slot, expiresAt });
        return { offered, messages: offered ? [offerMessage(entry, slot, expiresAt)] : [] };
      });
      if (!offered) return;
    } catch (err) {
      // Somebody was faster. When that time gets free again, the line is asked again.
      if (err instanceof Error && /SLOT_TAKEN|CUSTOMER_BUSY/.test(err.message)) return;
      throw err;
    }
    this.logger.info(
      { event: 'waitlist.offered', correlationId, waitlistId: entry.id },
      'Free time offered',
    );
    this.events.publish({ name: 'waitlist', userIds: [entry.customerId] });
    this.events.publish({ name: 'slots', consultantId: entry.consultantId });
  }
}

const offerMessage = (entry: WaitlistEntry, slot: Slot, expiresAt: number) => {
  const { customer, service, consultantName } = entry;
  return sendMessage({
    to: customer,
    referenceId: entry.id,
    type: 'waitlist.offer',
    title: 'A time is free for you',
    message: [
      `"${service.name}" with ${consultantName} is free on ${formatInZone(slot.startAt, customer.timezone)}.`,
      `This time is held for you until ${formatInZone(expiresAt, customer.timezone)}.`,
      'Book it on your waitlist in SlotSync. After that the next person gets it.',
    ].join(' '),
    expiresAt,
  });
};
