import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { formatLocalDate, toLocal } from '../../common/time.ts';
import { AvailabilityService } from '../availability/availability.service.ts';
import { toCsv } from './csv.ts';
import { EarningsRepository } from './earnings.repository.ts';
import { addUp, summarize } from './summary.ts';

const CSV_HEADER = ['Date', 'Start', 'Service', 'Customer', 'Fee INR', 'Platform INR', 'You INR'];

const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** What a consultant earned with sessions that took place. No money moves through SlotSync yet. */
@Injectable()
export class EarningsService {
  constructor(
    private readonly earnings: EarningsRepository,
    private readonly availability: AvailabilityService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  async summary(consultantId: string, wantedYear?: number) {
    const { year, timezone, earned, upcoming } = await this.sessionsOf(consultantId, wantedYear);
    return {
      year,
      timezone,
      years: await this.yearsOf(consultantId, timezone),
      ...summarize(earned, timezone),
      upcoming: addUp(upcoming),
    };
  }

  /** One line per session that took place. */
  async csv(consultantId: string, wantedYear?: number) {
    const { year, timezone, earned } = await this.sessionsOf(consultantId, wantedYear);
    const rows = earned.map((s) => {
      const { date, minute } = toLocal(s.startAt, timezone);
      const { grossInr, commissionInr, netInr } = addUp([s]);
      return [
        formatLocalDate(date),
        clock(minute),
        s.service.name,
        s.customerName,
        grossInr,
        commissionInr,
        netInr,
      ];
    });
    return { year, text: toCsv([CSV_HEADER, ...rows]) };
  }

  private async sessionsOf(consultantId: string, wantedYear?: number) {
    const timezone = await this.timezoneOf(consultantId);
    const year = wantedYear ?? toLocal(this.now(), timezone).date.year;
    // One day more on each side, because the year starts at another moment in every time zone.
    const sessions = await this.earnings.listSessions(
      consultantId,
      Date.UTC(year - 1, 11, 31),
      Date.UTC(year + 1, 0, 2),
    );
    const inYear = sessions.filter((s) => toLocal(s.startAt, timezone).date.year === year);
    const isOver = (s: { endAt: number }) => s.endAt <= this.now();
    return {
      year,
      timezone,
      earned: inYear.filter(isOver),
      upcoming: inYear.filter((s) => !isOver(s)),
    };
  }

  /** Every year from the first to the last session, and this one. Newest first. */
  private async yearsOf(consultantId: string, timezone: string): Promise<number[]> {
    const yearOf = (ms: number) => toLocal(ms, timezone).date.year;
    const thisYear = yearOf(this.now());
    const bounds = await this.earnings.findBounds(consultantId);
    const first = Math.min(thisYear, bounds ? yearOf(bounds.first) : thisYear);
    const last = Math.max(thisYear, bounds ? yearOf(bounds.last) : thisYear);
    return Array.from({ length: last - first + 1 }, (_, i) => last - i);
  }

  private async timezoneOf(consultantId: string) {
    return (await this.availability.getSchedule(consultantId)).timezone ?? 'UTC';
  }
}
