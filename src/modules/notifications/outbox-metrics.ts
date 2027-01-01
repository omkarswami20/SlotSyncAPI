import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { Metrics } from '../../metrics/metrics.ts';
import { OutboxRepository } from './outbox.repository.ts';

/** Shows when messages pile up or were given up, which is otherwise only in the log. */
@Injectable()
export class OutboxMetrics implements OnModuleInit {
  constructor(
    private readonly outbox: OutboxRepository,
    private readonly metrics: Metrics,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  onModuleInit(): void {
    this.metrics.addCollector(async () => {
      const { waiting, oldestWaitingAt, dead } = await this.outbox.summary();
      const age = oldestWaitingAt === null ? 0 : (this.now() - oldestWaitingAt) / 1000;
      return [
        {
          name: 'slotsync_outbox_waiting',
          help: 'Messages not delivered to the notification service yet.',
          value: waiting,
        },
        {
          name: 'slotsync_outbox_oldest_waiting_seconds',
          help: 'Age of the oldest of them, 0 without any.',
          value: age,
        },
        {
          name: 'slotsync_outbox_dead',
          help: 'Messages that were given up and need a look.',
          value: dead,
        },
      ];
    });
  }
}
