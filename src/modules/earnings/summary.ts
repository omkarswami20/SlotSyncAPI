import { formatLocalDate, toLocal } from '../../common/time.ts';

export interface PaidSession {
  startAt: number;
  endAt: number;
  service: { id: string; name: string };
  customerName: string;
  pricePaise: number;
  commissionPaise: number;
}

/** Adds up in paise, so that no cents get lost, and turns the result into rupees once. */
export function addUp(sessions: PaidSession[]) {
  const gross = sessions.reduce((sum, s) => sum + s.pricePaise, 0);
  const commission = sessions.reduce((sum, s) => sum + s.commissionPaise, 0);
  return {
    sessions: sessions.length,
    grossInr: gross / 100,
    commissionInr: commission / 100,
    netInr: (gross - commission) / 100,
  };
}

/** 2030-01: the month in which the session starts, on the consultant's own calendar. */
const monthOf = (s: PaidSession, timeZone: string) =>
  formatLocalDate(toLocal(s.startAt, timeZone).date).slice(0, 7);

function groupBy(sessions: PaidSession[], keyOf: (s: PaidSession) => string) {
  const groups = new Map<string, PaidSession[]>();
  for (const session of sessions) {
    const key = keyOf(session);
    const group = groups.get(key);
    if (group) group.push(session);
    else groups.set(key, [session]);
  }
  return groups;
}

/** Earned money, split by month and by service. The best paid service comes first. */
export function summarize(sessions: PaidSession[], timeZone: string) {
  const months = groupBy(sessions, (s) => monthOf(s, timeZone));
  const services = groupBy(sessions, (s) => s.service.id);
  return {
    earned: addUp(sessions),
    months: [...months]
      .map(([month, list]) => ({ month, ...addUp(list) }))
      .sort((a, b) => a.month.localeCompare(b.month)),
    services: [...services.values()]
      .map((list) => ({ ...list[0]!.service, ...addUp(list) }))
      .sort((a, b) => b.netInr - a.netInr || a.name.localeCompare(b.name)),
  };
}
