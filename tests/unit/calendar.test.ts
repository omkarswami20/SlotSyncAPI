import { describe, expect, it } from 'vitest';
import { toCalendarFile, type CalendarEvent } from '../../src/modules/bookings/calendar.ts';

const event: CalendarEvent = {
  id: 'booking-1',
  sequence: 2,
  startAt: Date.UTC(2030, 0, 15, 9),
  endAt: Date.UTC(2030, 0, 15, 10, 30),
  cancelled: false,
  title: 'Career call with Asha',
  description: 'Booked on SlotSync.',
  location: null,
};
const file = (change: Partial<CalendarEvent> = {}) =>
  toCalendarFile({ ...event, ...change }, Date.UTC(2030, 0, 1));
/** What a calendar program reads: folded lines joined again. */
const read = (text: string) => text.replaceAll('\r\n ', '').split('\r\n');

describe('toCalendarFile', () => {
  it('writes UTC times and a stable id', () => {
    expect(read(file())).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//SlotSync//Bookings//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:booking-1@slotsync',
      'SEQUENCE:2',
      'DTSTAMP:20300101T000000Z',
      'DTSTART:20300115T090000Z',
      'DTEND:20300115T103000Z',
      'STATUS:CONFIRMED',
      'SUMMARY:Career call with Asha',
      'DESCRIPTION:Booked on SlotSync.',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ]);
    expect(read(file({ cancelled: true }))).toContain('STATUS:CANCELLED');
    const link = 'https://meet.example.com/a';
    expect(read(file({ location: link }))).toContain(`LOCATION:${link}`);
  });

  it('escapes special characters', () => {
    const lines = read(file({ title: 'a,b;c\\d: "e"' }));
    expect(lines).toContain('SUMMARY:a\\,b\\;c\\\\d: "e"');
  });

  it('never lets typed text start a new line', () => {
    for (const lineBreak of ['\r\n', '\n', '\r', '\u2028']) {
      const lines = read(file({ description: `Hi${lineBreak}ATTENDEE:mailto:x@example.com` }));
      expect(lines).toContain('DESCRIPTION:Hi\\nATTENDEE:mailto:x@example.com');
      expect(lines.filter((l) => l.startsWith('ATTENDEE'))).toEqual([]);
    }
    expect(read(file({ title: 'a\u0000b\u0007' }))).toContain('SUMMARY:ab');
  });

  it('folds lines at 75 bytes without cutting a letter', () => {
    const title = 'नमस्ते 👋 '.repeat(20).trim();
    const text = file({ title });
    for (const line of text.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(text).not.toContain('\uFFFD');
    expect(read(text)).toContain(`SUMMARY:${title}`);
  });
});
