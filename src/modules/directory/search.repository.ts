import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import { toOffering, type Offering } from '../services/services.service.ts';
import { toListed, type ListedConsultant } from './directory.repository.ts';
import type { SearchQuery } from './directory.schemas.ts';

const ORDER: Record<SearchQuery['sort'], string> = {
  name: 'c.full_name COLLATE NOCASE',
  'price-low': 'MIN(s.price_paise)',
  'price-high': 'MAX(s.price_paise) DESC',
  rating: 'c.rating_average DESC NULLS LAST, c.rating_count DESC',
};
const SEARCHED_TEXT = `(s.name || ' ' || c.full_name || ' ' || COALESCE(c.headline, ''))`;
const FROM = 'FROM listed_consultants c JOIN services s ON s.consultant_id = c.id';

/** `%` and `_` are wildcards in LIKE. A person who types them means the characters. */
const contains = (word: string) => `%${word.replace(/[\\%_]/g, '\\$&')}%`;

/** The conditions that one service has to meet, all of them together. */
function toWhere(viewerId: string, q: SearchQuery) {
  const conditions = ['s.active = 1', 'c.id != ?'];
  const args: (string | number)[] = [viewerId];
  const add = (condition: string, value: string | number | undefined) => {
    if (value === undefined) return;
    conditions.push(condition);
    args.push(value);
  };
  for (const word of q.q.split(/\s+/).filter(Boolean)) {
    add(`${SEARCHED_TEXT} LIKE ? ESCAPE '\\'`, contains(word));
  }
  add('s.price_paise >= ?', q.minPrice && q.minPrice * 100);
  add('s.price_paise <= ?', q.maxPrice === undefined ? undefined : q.maxPrice * 100);
  add('s.duration_minutes >= ?', q.minDuration);
  add('s.duration_minutes <= ?', q.maxDuration);
  add('c.rating_average >= ?', q.minRating);
  if (q.favourites === 'true') {
    add('c.id IN (SELECT consultant_id FROM favourites WHERE customer_id = ?)', viewerId);
  }
  return { where: `WHERE ${conditions.join(' AND ')}`, args };
}

@Injectable()
export class SearchRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** One page of consultants with the services that match. Somebody never finds themselves. */
  async search(viewerId: string, q: SearchQuery) {
    const { where, args } = toWhere(viewerId, q);
    const [page, count] = await Promise.all([
      this.db.execute({
        sql: `SELECT c.* ${FROM} ${where} GROUP BY c.id
              ORDER BY ${ORDER[q.sort]}, c.full_name COLLATE NOCASE, c.id LIMIT ? OFFSET ?`,
        args: [...args, q.limit, (q.page - 1) * q.limit],
      }),
      this.db.execute({ sql: `SELECT COUNT(DISTINCT c.id) AS n ${FROM} ${where}`, args }),
    ]);
    const consultants = page.rows.map(toListed);
    const services = await this.matchingServices(consultants, where, args);
    return {
      consultants: consultants.map((c) => ({
        ...c,
        services: services.filter((s) => s.consultantId === c.id),
      })),
      total: Number(count.rows[0]?.n ?? 0),
    };
  }

  private async matchingServices(
    consultants: ListedConsultant[],
    where: string,
    args: (string | number)[],
  ): Promise<Offering[]> {
    if (consultants.length === 0) return [];
    const res = await this.db.execute({
      sql: `SELECT s.* ${FROM} ${where} AND c.id IN (${consultants.map(() => '?').join(', ')})
            ORDER BY s.price_paise, s.created_at`,
      args: [...args, ...consultants.map((c) => c.id)],
    });
    return res.rows.map(toOffering);
  }
}
