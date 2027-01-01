import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { LOGGER } from '../logging/logger.ts';

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

export interface Gauge {
  name: string;
  help: string;
  value: number;
}
type Labels = Record<string, string | number>;

interface Histogram {
  labels: Labels;
  /** How many took at most BUCKETS[i] seconds. */
  counts: number[];
  sum: number;
  count: number;
}

const text = (labels: Labels) =>
  Object.entries(labels)
    .map(([name, value]) => `${name}=${JSON.stringify(String(value))}`)
    .join(',');

const head = (name: string, type: string, help: string) => [
  `# HELP ${name} ${help}`,
  `# TYPE ${name} ${type}`,
];

/**
 * Numbers about this process in the Prometheus text format. Labels come from fixed lists (route
 * patterns, error codes), never from a request: no ids, names or addresses, and no endless series.
 * Written by hand, because three kinds of numbers do not justify a dependency.
 */
@Injectable()
export class Metrics {
  private readonly requests = new Map<string, Histogram>();
  private readonly errors = new Map<string, number>();
  private readonly collectors: (() => Gauge[] | Promise<Gauge[]>)[] = [];

  constructor(@Inject(LOGGER) private readonly logger: Logger) {}

  observeRequest(labels: { method: string; route: string; status: number }, seconds: number): void {
    const key = text(labels);
    let h = this.requests.get(key);
    if (!h) {
      h = { labels, counts: BUCKETS.map(() => 0), sum: 0, count: 0 };
      this.requests.set(key, h);
    }
    BUCKETS.forEach((limit, i) => {
      if (seconds <= limit) h.counts[i]!++;
    });
    h.sum += seconds;
    h.count++;
  }

  countError(code: string): void {
    this.errors.set(code, (this.errors.get(code) ?? 0) + 1);
  }

  /** For values that are looked up when somebody asks, such as the size of a queue. */
  addCollector(collect: () => Gauge[] | Promise<Gauge[]>): void {
    this.collectors.push(collect);
  }

  async render(): Promise<string> {
    const duration = 'slotsync_http_request_duration_seconds';
    const lines = head(duration, 'histogram', 'Time to answer, by route pattern.');
    for (const { labels, counts, sum, count } of this.requests.values()) {
      BUCKETS.forEach((le, i) =>
        lines.push(`${duration}_bucket{${text({ ...labels, le })}} ${counts[i]}`),
      );
      lines.push(`${duration}_bucket{${text({ ...labels, le: '+Inf' })}} ${count}`);
      lines.push(`${duration}_sum{${text(labels)}} ${sum}`);
      lines.push(`${duration}_count{${text(labels)}} ${count}`);
    }
    const errors = 'slotsync_errors_total';
    lines.push(...head(errors, 'counter', 'Refused requests by error code, e.g. SLOT_TAKEN.'));
    for (const [code, n] of this.errors) lines.push(`${errors}{${text({ code })}} ${n}`);
    for (const { name, help, value } of await this.collect()) {
      lines.push(...head(name, 'gauge', help), `${name} ${value}`);
    }
    return `${lines.join('\n')}\n`;
  }

  /** One that fails, for example without a database, must not hide the other numbers. */
  private async collect(): Promise<Gauge[]> {
    const found = await Promise.all(
      this.collectors.map(async (collect) => {
        try {
          return await collect();
        } catch (err) {
          this.logger.warn({ event: 'metrics.collect_failed', err }, 'Could not read a metric');
          return [];
        }
      }),
    );
    const process_ = [
      { name: 'process_uptime_seconds', help: 'Since the start.', value: process.uptime() },
      {
        name: 'process_resident_memory_bytes',
        help: 'Memory of the process.',
        value: process.memoryUsage.rss(),
      },
    ];
    return [...found.flat(), ...process_];
  }
}
