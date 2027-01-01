/** Time zone helpers built on Intl, so no date library is needed. All instants are UTC ms. */

export interface LocalDate {
  year: number;
  month: number; // 1-12
  day: number;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Offset of a zone from UTC at an instant, in ms (local = utc + offset). */
export function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatterFor(timeZone).formatToParts(new Date(utcMs))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  const asUtc = Date.UTC(
    parts.year!,
    parts.month! - 1,
    parts.day!,
    parts.hour!,
    parts.minute!,
    parts.second!,
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * The UTC instant of a local wall-clock time (minutes after local midnight) in a zone.
 * Returns null if that local time does not exist (skipped by a spring-forward change).
 * If it happens twice (fall-back change) the earlier instant is returned.
 */
export function localToUtc(date: LocalDate, minuteOfDay: number, timeZone: string): number | null {
  const wall = Date.UTC(date.year, date.month - 1, date.day, 0, minuteOfDay);
  // Try both candidate offsets around the instant; keep those that map back to the same wall time.
  const guess = zoneOffsetMs(wall, timeZone);
  const candidates = new Set([wall - guess, wall - zoneOffsetMs(wall - guess, timeZone)]);
  const valid = [...candidates].filter((utc) => utc + zoneOffsetMs(utc, timeZone) === wall);
  return valid.length > 0 ? Math.min(...valid) : null;
}

/** The first instant of a date in a zone. A few zones skip midnight when their clocks change. */
export function startOfDay(date: LocalDate, timeZone: string): number {
  for (let minute = 0; minute <= 180; minute += 30) {
    const utc = localToUtc(date, minute, timeZone);
    if (utc !== null) return utc;
  }
  throw new RangeError('This date does not exist in that time zone.');
}

export function parseLocalDate(value: string): LocalDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day };
}

export function formatLocalDate(d: LocalDate): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.year, 4)}-${p(d.month)}-${p(d.day)}`;
}

export function addDays(d: LocalDate, days: number): LocalDate {
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day + days));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

/** "Monday, 4 January 2027 at 9:00 am (Asia/Kolkata time)", for messages that people read. */
export function formatInZone(utcMs: number, timeZone: string): string {
  const text = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(utcMs);
  // Intl puts a special narrow space before am/pm, which some mail programs show as a box.
  return `${text.replace(/\u202f/g, ' ')} (${timeZone} time)`;
}

/** The calendar date and the minute of the day that a clock in the zone shows at an instant. */
export function toLocal(utcMs: number, timeZone: string): { date: LocalDate; minute: number } {
  const wall = new Date(utcMs + zoneOffsetMs(utcMs, timeZone));
  return {
    date: {
      year: wall.getUTCFullYear(),
      month: wall.getUTCMonth() + 1,
      day: wall.getUTCDate(),
    },
    minute: wall.getUTCHours() * 60 + wall.getUTCMinutes(),
  };
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdayOf(d: LocalDate): number {
  return new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
}

export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round(
    (Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) /
      86_400_000,
  );
}
