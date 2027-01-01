import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { badRequest, conflict, notFound } from '../../common/errors.ts';
import { addDays, formatLocalDate, parseLocalDate, toLocal } from '../../common/time.ts';
import { AppEvents } from '../../events/app-events.ts';
import { AvailabilityRepository } from './availability.repository.ts';
import { parseClock } from './availability.schemas.ts';
import {
  ExceptionsRepository,
  type PlannedSession,
  type SavedException,
} from './exceptions.repository.ts';
import type { ExceptionInput, ExceptionsQuery } from './exceptions.schemas.ts';

const MAX_DAYS_AHEAD = 365;
const DAY_MS = 86_400_000;

/** A changed day, with the sessions that were booked before and no longer fit its hours. */
export interface ExceptionWithConflicts extends SavedException {
  conflicts: PlannedSession[];
}

/** Single days on which a consultant is off or works other hours than usual. */
@Injectable()
export class ExceptionsService {
  constructor(
    private readonly exceptions: ExceptionsRepository,
    private readonly availability: AvailabilityRepository,
    private readonly events: AppEvents,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  async save(consultantId: string, input: ExceptionInput): Promise<ExceptionWithConflicts> {
    const timezone = await this.availability.getTimezone(consultantId);
    if (!timezone) {
      throw conflict('SCHEDULE_NOT_SET', 'Set your time zone and weekly hours first.');
    }
    const { date: today } = toLocal(this.now(), timezone);
    const last = formatLocalDate(addDays(today, MAX_DAYS_AHEAD));
    if (input.date < formatLocalDate(today) || input.date > last) {
      const message = `Choose a day from today until ${MAX_DAYS_AHEAD} days ahead.`;
      throw badRequest(message, [{ field: 'date', message }]);
    }
    const hours = input.hours.map((h) => ({
      startMinute: parseClock(h.start) ?? 0,
      endMinute: parseClock(h.end) ?? 0,
    }));
    const id = await this.exceptions.save(consultantId, input.date, hours);
    this.events.publish({ name: 'slots', consultantId });
    const saved = { id, date: input.date, hours };
    return { ...saved, conflicts: await this.conflictsOn(consultantId, timezone, saved) };
  }

  /** Changed days from today on. */
  async list(consultantId: string, { page, limit }: ExceptionsQuery) {
    const timezone = (await this.availability.getTimezone(consultantId)) ?? 'UTC';
    const today = formatLocalDate(toLocal(this.now(), timezone).date);
    const [saved, total] = await Promise.all([
      this.exceptions.listFrom(consultantId, today, limit, (page - 1) * limit),
      this.exceptions.countFrom(consultantId, today),
    ]);
    const exceptions = await Promise.all(
      saved.map(async (e) => ({
        ...e,
        conflicts: await this.conflictsOn(consultantId, timezone, e),
      })),
    );
    return { exceptions, page, limit, total };
  }

  async remove(consultantId: string, id: string): Promise<void> {
    if (!(await this.exceptions.remove(consultantId, id))) throw notFound('Day not found.');
    this.events.publish({ name: 'slots', consultantId });
  }

  /**
   * Found again on every read instead of stored, so a booking that was made in the same moment as
   * the change is reported too, and one that was moved or cancelled disappears.
   */
  private async conflictsOn(consultantId: string, timezone: string, day: SavedException) {
    const { year, month, day: dayOfMonth } = parseLocalDate(day.date)!;
    const utcMidnight = Date.UTC(year, month - 1, dayOfMonth);
    const sessions = await this.exceptions.listSessions(
      consultantId,
      Math.max(utcMidnight - DAY_MS, this.now()), // a local day is within one day of the UTC one
      utcMidnight + 2 * DAY_MS,
    );
    return sessions.filter((s) => {
      const start = toLocal(s.startAt, timezone);
      const endMinute = start.minute + (s.endAt - s.startAt) / 60_000;
      const fits = day.hours.some((h) => h.startMinute <= start.minute && endMinute <= h.endMinute);
      return formatLocalDate(start.date) === day.date && !fits;
    });
  }
}
