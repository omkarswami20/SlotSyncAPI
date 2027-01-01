import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Response } from 'express';
import type { Logger } from 'pino';
import { AppError } from '../../common/errors.ts';
import { ENV, type Env } from '../../config/env.ts';
import { AppEvents, type AppEvent } from '../../events/app-events.ts';
import { LOGGER } from '../../logging/logger.ts';
import { Metrics } from '../../metrics/metrics.ts';
import { AuthService } from '../auth/auth.service.ts';

/** Browsers allow about six connections to one server, so a person with many tabs needs the rest. */
const MAX_PER_PERSON = 4;
const MAX_TOTAL = 500;

export interface Viewer {
  userId: string;
  sessionHash: string;
  /** Also told when this consultant's free times change. */
  consultantId: string | undefined;
}
interface Stream extends Viewer {
  res: Response;
}

/**
 * The open Server-Sent Events connections. Each one belongs to a login session: it ends as soon as
 * that session does, also when the session ended in a way nobody announced (see `checkSessions`).
 */
@Injectable()
export class LiveStreams implements OnModuleInit, OnModuleDestroy {
  private readonly streams = new Set<Stream>();
  private stopping = false;
  private heartbeat: NodeJS.Timeout | undefined;
  private unsubscribe: () => void = () => undefined;

  constructor(
    private readonly events: AppEvents,
    private readonly auth: AuthService,
    private readonly metrics: Metrics,
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.events.subscribe((event) => this.forward(event));
    this.metrics.addCollector(() => [
      { name: 'slotsync_live_streams', help: 'Open live connections.', value: this.streams.size },
    ]);
    this.heartbeat = setInterval(() => this.beat(), this.env.LIVE_HEARTBEAT_MS).unref();
  }

  /** Nest calls this before it closes the HTTP server, which would wait for open streams. */
  onModuleDestroy(): void {
    this.stopping = true;
    clearInterval(this.heartbeat);
    this.unsubscribe();
    for (const stream of this.streams) this.end(stream, 'server_stopping');
  }

  get count(): number {
    return this.streams.size;
  }

  open(res: Response, viewer: Viewer): void {
    if (this.stopping || this.streams.size >= MAX_TOTAL) {
      throw new AppError('SERVICE_UNAVAILABLE', 'Live updates are not available right now.');
    }
    if (this.of([viewer.userId]).length >= MAX_PER_PERSON) {
      throw new AppError('RATE_LIMITED', `At most ${MAX_PER_PERSON} pages can be live at once.`);
    }
    const stream: Stream = { ...viewer, res };
    this.streams.add(stream);
    res.on('close', () => this.streams.delete(stream));
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no', // some proxies collect the answer otherwise
    });
    // After a restart all browsers come back: not all in the same moment.
    res.write(`retry: ${2000 + Math.floor(Math.random() * 3000)}\n\n`);
    send(stream, 'ready', { userId: viewer.userId });
    // The session may have ended while this request was on its way here.
    void this.checkSessions([stream]);
  }

  private forward(event: AppEvent): void {
    switch (event.name) {
      case 'slots': {
        const { consultantId } = event;
        for (const s of this.streams) {
          if (s.consultantId === consultantId || s.userId === consultantId) {
            send(s, 'slots', { consultantId });
          }
        }
        return;
      }
      case 'bookings':
        for (const s of this.of(event.userIds)) {
          send(s, 'bookings', { bookingId: event.bookingId });
        }
        return;
      case 'sessions':
        void this.checkSessions(this.of(event.userIds));
        return;
      default:
        for (const s of this.of(event.userIds)) send(s, event.name, {});
    }
  }

  /** Keeps proxies from closing quiet connections, and finds the ones that are dead. */
  private beat(): void {
    for (const { res } of this.streams) {
      // Nothing was read since the last beat although the buffer is full: give the memory back.
      if (res.writableNeedDrain) res.destroy();
      else res.write(': ping\n\n');
    }
    void this.checkSessions([...this.streams]);
  }

  private async checkSessions(streams: Stream[]): Promise<void> {
    if (streams.length === 0) return;
    try {
      const active = await this.auth.activeSessions(streams.map((s) => s.sessionHash));
      for (const s of streams) if (!active.has(s.sessionHash)) this.end(s, 'session_ended');
    } catch (err) {
      // The next beat checks again.
      this.logger.warn({ event: 'live.check_failed', err }, 'Could not check live sessions');
    }
  }

  private end(stream: Stream, reason: 'session_ended' | 'server_stopping'): void {
    if (!this.streams.delete(stream)) return;
    send(stream, 'end', { reason });
    stream.res.end();
  }

  private of(userIds: string[]): Stream[] {
    return [...this.streams].filter((s) => userIds.includes(s.userId));
  }
}

const send = ({ res }: Stream, name: string, data: object) =>
  res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
