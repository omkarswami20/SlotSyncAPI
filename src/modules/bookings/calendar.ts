/** One event as an iCalendar file (RFC 5545), readable by Google, Apple and Outlook calendars. */
export interface CalendarEvent {
  id: string;
  /** Goes up with every change, so a second import updates the event instead of adding one. */
  sequence: number;
  startAt: number;
  endAt: number;
  cancelled: boolean;
  title: string;
  description: string;
  /** Where it happens: the meeting link, if there is one. */
  location: string | null;
}

const MAX_LINE_BYTES = 75;
const LINE_END = '\r\n';

/** 20300115T090000Z: UTC, so the file needs no time zone rules. */
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');

/**
 * Names and notes are typed by people. A raw line break would start a new property, so somebody
 * could add fields to the calendar of the other person.
 */
const escapeText = (text: string) =>
  text
    .replace(/[\\;,]/g, '\\$&')
    .replace(/\r\n|[\r\n\u2028\u2029]/g, '\\n')
    .replace(/\p{Cc}/gu, '');

/** Long lines continue on the next line after a space. Counted in bytes, without cutting a letter. */
function fold(line: string): string {
  const parts: string[] = [];
  let part = '';
  let bytes = 0;
  for (const letter of line) {
    const size = Buffer.byteLength(letter);
    if (bytes + size > MAX_LINE_BYTES) {
      parts.push(part);
      part = ' ';
      bytes = 1;
    }
    part += letter;
    bytes += size;
  }
  return [...parts, part].join(LINE_END);
}

export function toCalendarFile(event: CalendarEvent, now: number): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SlotSync//Bookings//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.id}@slotsync`,
    `SEQUENCE:${event.sequence}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(event.startAt)}`,
    `DTEND:${stamp(event.endAt)}`,
    `STATUS:${event.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    `SUMMARY:${escapeText(event.title)}`,
    `DESCRIPTION:${escapeText(event.description)}`,
    ...(event.location ? [`LOCATION:${escapeText(event.location)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map((line) => fold(line) + LINE_END).join('');
}
