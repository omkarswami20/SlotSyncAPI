import { describe, expect, it } from 'vitest';
import { parseLocalDate } from '../../src/common/time.ts';
import { generateSlots } from '../../src/modules/availability/slots.ts';

const d = (s: string) => parseLocalDate(s)!;
const starts = (slots: { startAt: number }[]) =>
  slots.map((s) => new Date(s.startAt).toISOString());
const MON_9_TO_11 = [{ weekday: 1, startMinute: 9 * 60, endMinute: 11 * 60 }];

describe('generateSlots', () => {
  it('splits a rule into back-to-back slots on the matching weekday only', () => {
    const slots = generateSlots({
      timeZone: 'UTC',
      rules: MON_9_TO_11,
      durationMinutes: 30,
      from: d('2026-06-15'), // Monday
      to: d('2026-06-21'),
    });
    expect(starts(slots)).toEqual([
      '2026-06-15T09:00:00.000Z',
      '2026-06-15T09:30:00.000Z',
      '2026-06-15T10:00:00.000Z',
      '2026-06-15T10:30:00.000Z',
    ]);
  });

  it('drops a final slot that would run past the end of the rule', () => {
    const slots = generateSlots({
      timeZone: 'UTC',
      rules: MON_9_TO_11,
      durationMinutes: 45,
      from: d('2026-06-15'),
      to: d('2026-06-15'),
    });
    expect(starts(slots)).toEqual(['2026-06-15T09:00:00.000Z', '2026-06-15T09:45:00.000Z']);
  });

  it('leaves the buffer between slots, but not after the last one', () => {
    const slots = generateSlots({
      timeZone: 'UTC',
      rules: MON_9_TO_11,
      durationMinutes: 50,
      bufferMinutes: 20,
      from: d('2026-06-15'),
      to: d('2026-06-15'),
    });
    expect(starts(slots)).toEqual(['2026-06-15T09:00:00.000Z', '2026-06-15T10:10:00.000Z']);
  });

  it('uses the consultant time zone', () => {
    const slots = generateSlots({
      timeZone: 'Asia/Kolkata',
      rules: MON_9_TO_11,
      durationMinutes: 60,
      from: d('2026-06-15'),
      to: d('2026-06-15'),
    });
    expect(starts(slots)).toEqual(['2026-06-15T03:30:00.000Z', '2026-06-15T04:30:00.000Z']);
  });

  it('skips a slot that falls in the spring-forward gap', () => {
    const slots = generateSlots({
      timeZone: 'America/New_York',
      rules: [{ weekday: 0, startMinute: 90, endMinute: 4 * 60 + 30 }], // Sunday 01:30-04:30
      durationMinutes: 60,
      from: d('2026-03-08'),
      to: d('2026-03-08'),
    });
    // 01:30 exists (06:30Z), 02:30 does not, 03:30 exists (07:30Z, now EDT).
    expect(starts(slots)).toEqual(['2026-03-08T06:30:00.000Z', '2026-03-08T07:30:00.000Z']);
  });

  it('uses the hours of an exception instead of the weekly ones', () => {
    const slots = generateSlots({
      timeZone: 'UTC',
      rules: MON_9_TO_11,
      exceptions: [
        { date: '2026-06-15', hours: [] }, // a Monday off
        { date: '2026-06-16', hours: [{ startMinute: 600, endMinute: 660 }] },
      ],
      durationMinutes: 60,
      from: d('2026-06-15'),
      to: d('2026-06-22'),
    });
    expect(starts(slots)).toEqual([
      '2026-06-16T10:00:00.000Z',
      '2026-06-22T09:00:00.000Z',
      '2026-06-22T10:00:00.000Z',
    ]);
  });

  it('rejects a backwards or oversized range', () => {
    const base = { timeZone: 'UTC', rules: MON_9_TO_11, durationMinutes: 30 };
    expect(() => generateSlots({ ...base, from: d('2026-06-16'), to: d('2026-06-15') })).toThrow(
      RangeError,
    );
    expect(() => generateSlots({ ...base, from: d('2026-06-01'), to: d('2026-08-01') })).toThrow(
      RangeError,
    );
  });
});
