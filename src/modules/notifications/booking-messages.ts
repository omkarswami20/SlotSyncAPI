import { formatInZone } from '../../common/time.ts';

export type BookingEvent = 'booking.confirmed' | 'booking.cancelled' | 'booking.rescheduled';

interface Person {
  id: string;
  name: string;
  email: string;
}

/** Everything about a booking that its messages mention. */
export interface BookingDetails {
  id: string;
  customer: Person;
  consultant: Person;
  serviceName: string;
  startAt: number;
  /** The consultant's time zone. It is used for both people: customers have none stored. */
  timezone: string;
  cancelReason: string | null;
}

/** One call to the notification service, not sent yet. */
export interface OutboxMessage {
  kind: 'send' | 'cancel_reminders';
  payload: Record<string, unknown>;
  /** Not worth sending after this moment. */
  expiresAt: number | null;
}

const REMIND_BEFORE_MS = 60 * 60_000;

/** The messages for one change of a booking, in the order in which they must be delivered. */
export function messagesFor(
  event: BookingEvent,
  booking: BookingDetails,
  now: number,
  previousStartAt?: number,
): OutboxMessage[] {
  const { customer, consultant, serviceName, startAt, timezone, cancelReason } = booking;
  const when = formatInZone(startAt, timezone);
  const forCustomer = `"${serviceName}" with ${consultant.name}`;
  const forConsultant = `"${serviceName}" with ${customer.name}`;

  const send = (
    type: BookingEvent | 'booking.reminder',
    to: Person,
    title: string,
    message: string,
  ): OutboxMessage => ({
    kind: 'send',
    payload: {
      userRef: to.id,
      referenceId: booking.id,
      type,
      recipient: { email: to.email, name: to.name },
      title,
      message,
    },
    expiresAt: null,
  });
  const toBoth = (type: BookingEvent | 'booking.reminder', title: string, rest: string) => [
    send(type, customer, title, `Your session ${forCustomer} ${rest}`),
    send(type, consultant, title, `Your session ${forConsultant} ${rest}`),
  ];

  const remindAt = startAt - REMIND_BEFORE_MS;
  const reminders =
    remindAt > now
      ? toBoth('booking.reminder', 'Session reminder', `starts on ${when}.`).map((m) => ({
          ...m,
          payload: { ...m.payload, sendAt: new Date(remindAt).toISOString() },
          expiresAt: startAt,
        }))
      : [];
  const cancelReminders: OutboxMessage = {
    kind: 'cancel_reminders',
    payload: { referenceId: booking.id, types: ['booking.reminder'] },
    expiresAt: null,
  };

  switch (event) {
    case 'booking.confirmed':
      return [...toBoth(event, 'Booking confirmed', `is booked for ${when}.`), ...reminders];
    case 'booking.cancelled': {
      const reason = cancelReason ? ` ${cancelReason}` : '';
      return [
        cancelReminders,
        ...toBoth(event, 'Booking cancelled', `on ${when} was cancelled.${reason}`),
      ];
    }
    case 'booking.rescheduled': {
      const from = previousStartAt ? ` from ${formatInZone(previousStartAt, timezone)}` : '';
      return [
        cancelReminders, // before the new ones exist, or it would cancel those as well
        ...toBoth(event, 'Booking moved', `was moved${from} to ${when}.`),
        ...reminders,
      ];
    }
  }
}
