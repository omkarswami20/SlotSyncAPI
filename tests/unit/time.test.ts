import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysBetween,
  isValidTimeZone,
  localToUtc,
  parseLocalDate,
  weekdayOf,
  zoneOffsetMs,
} from '../../src/common/time.ts';

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const d = (s: string) => parseLocalDate(s)!;

describe('time zones', () => {
  it('validates IANA names', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });

  it('converts local wall time to UTC', () => {
    expect(iso(localToUtc(d('2026-06-15'), 9 * 60, 'America/New_York'))).toBe(
      '2026-06-15T13:00:00.000Z',
    );
    expect(iso(localToUtc(d('2026-01-15'), 9 * 60, 'America/New_York'))).toBe(
      '2026-01-15T14:00:00.000Z',
    );
    expect(iso(localToUtc(d('2026-06-15'), 9 * 60, 'Asia/Kolkata'))).toBe(
      '2026-06-15T03:30:00.000Z',
    );
    expect(iso(localToUtc(d('2026-06-15'), 9 * 60, 'UTC'))).toBe('2026-06-15T09:00:00.000Z');
  });

  it('keeps 09:00 local across a daylight-saving change', () => {
    // US clocks jump forward on 2026-03-08: same wall time, different UTC instant.
    expect(iso(localToUtc(d('2026-03-07'), 9 * 60, 'America/New_York'))).toBe(
      '2026-03-07T14:00:00.000Z',
    );
    expect(iso(localToUtc(d('2026-03-09'), 9 * 60, 'America/New_York'))).toBe(
      '2026-03-09T13:00:00.000Z',
    );
  });

  it('returns null for a wall time skipped by spring-forward', () => {
    expect(localToUtc(d('2026-03-08'), 2 * 60 + 30, 'America/New_York')).toBeNull();
  });

  it('returns the earlier instant for a wall time that happens twice (fall-back)', () => {
    // 2026-11-01 01:30 New York occurs at 05:30Z (EDT) and 06:30Z (EST).
    expect(iso(localToUtc(d('2026-11-01'), 90, 'America/New_York'))).toBe(
      '2026-11-01T05:30:00.000Z',
    );
  });

  it('reports offsets', () => {
    expect(zoneOffsetMs(Date.UTC(2026, 0, 1), 'Asia/Kolkata')).toBe(5.5 * 3_600_000);
  });
});

describe('local dates', () => {
  it('parses and rejects dates', () => {
    expect(parseLocalDate('2026-02-30')).toBeNull();
    expect(parseLocalDate('2026-2-3')).toBeNull();
    expect(parseLocalDate('2026-02-28')).toEqual({ year: 2026, month: 2, day: 28 });
  });
  it('does date maths', () => {
    expect(addDays(d('2026-12-31'), 1)).toEqual(d('2027-01-01'));
    expect(daysBetween(d('2026-01-01'), d('2026-01-31'))).toBe(30);
    expect(weekdayOf(d('2026-12-20'))).toBe(0); // a Sunday
  });
});
