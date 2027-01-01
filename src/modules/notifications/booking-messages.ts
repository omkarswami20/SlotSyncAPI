import { formatInZone } from '../../common/time.ts';

export type BookingEvent = 'booking.confirmed' | 'booking.cancelled' | 'booking.rescheduled';

export interface Person {
  id: string;
  name: string;
  email: string;
  /** Every person reads times in their own zone. */
  timezone: string;
  suspended: boolean;
}

/** Everything about a booking that its messages mention. */
export interface BookingDetails {
  id: string;
  customer: Person;
  consultant: Person;
  serviceName: string;
  startAt: number;
  /** One of the two people, or an admin. Null while the booking stands. */
  cancelledBy: string | null;
  cancelReason: string | null;
}

/** One call to the notification service, not sent yet. */
export interface OutboxMessage {
  kind: 'send' | 'cancel_reminders';
  payload: { referenceId: string } & Record<string, unknown>;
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
  const { startAt } = booking;
  const remindAt = startAt - REMIND_BEFORE_MS;
  const reminders =
    remindAt > now
      ? toBoth(booking, 'booking.reminder', 'Session reminder', (me, session) =>
          [
            `${session} starts on ${formatInZone(startAt, me.timezone)}.`,
            'The meeting link is on My bookings.',
          ].join(' '),
        ).map((m) => ({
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
      return [
        ...toBoth(booking, event, 'Booking confirmed', (me, session) => {
          const link =
            me === booking.consultant
              ? 'Please add the meeting link on My bookings.'
              : `The meeting link appears on My bookings when ${booking.consultant.name} adds it.`;
          return `${session} is booked for ${formatInZone(startAt, me.timezone)}. ${link}`;
        }),
        ...reminders,
      ];
    case 'booking.cancelled':
      return [
        cancelReminders,
        ...toBoth(booking, event, 'Booking cancelled', (me) => cancelledText(booking, me)),
      ];
    case 'booking.rescheduled':
      return [
        cancelReminders, // before the new ones exist, or it would cancel those as well
        ...toBoth(booking, event, 'Booking moved', (me, session) => {
          const from = previousStartAt ? ` from ${formatInZone(previousStartAt, me.timezone)}` : '';
          return `${session} was moved${from} to ${formatInZone(startAt, me.timezone)}.`;
        }),
        ...reminders,
      ];
  }
}

/** The mail already starts with "Hi <name>,", so no text may greet. */
function toBoth(
  booking: BookingDetails,
  type: BookingEvent | 'booking.reminder',
  title: string,
  text: (me: Person, session: string) => string,
): OutboxMessage[] {
  const { customer, consultant, serviceName } = booking;
  return [customer, consultant].map((me) => {
    const other = me === customer ? consultant : customer;
    const message = text(me, `Your session "${serviceName}" with ${other.name}`);
    return sendMessage({ to: me, referenceId: booking.id, type, title, message });
  });
}

export const sendMessage = (m: {
  to: Pick<Person, 'id' | 'name' | 'email'>;
  referenceId: string;
  type: string;
  title: string;
  message: string;
  expiresAt?: number;
}): OutboxMessage => ({
  kind: 'send',
  payload: {
    userRef: m.to.id,
    referenceId: m.referenceId,
    type: m.type,
    recipient: { email: m.to.email, name: m.to.name },
    title: m.title,
    message: m.message,
  },
  expiresAt: m.expiresAt ?? null,
});

function cancelledText(booking: BookingDetails, me: Person): string {
  const { customer, consultant, serviceName, cancelledBy, cancelReason } = booking;
  const other = me === customer ? consultant : customer;
  const when = formatInZone(booking.startAt, me.timezone);
  if (cancelledBy === me.id) {
    return `You cancelled your session "${serviceName}" with ${other.name} on ${when}.`;
  }
  if (cancelledBy === other.id) {
    return `${other.name} cancelled your session "${serviceName}" on ${when}.`;
  }
  const cancelled = `Your session "${serviceName}" with ${other.name} on ${when} was cancelled`;
  if (me.suspended) return `${cancelled} because your SlotSync account was suspended.`;
  return `${cancelled} by SlotSync.${cancelReason ? ` ${cancelReason}` : ''}`;
}
