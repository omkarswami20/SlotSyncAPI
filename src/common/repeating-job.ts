import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { Logger } from 'pino';

/**
 * Background work that runs at startup and then again and again. The next round is planned only when
 * this one is over, so two never run at once. A failure is logged and never stops the server.
 */
export abstract class RepeatingJob implements OnApplicationBootstrap, OnModuleDestroy {
  protected stopped = false;
  private timer: NodeJS.Timeout | undefined;
  private round: Promise<void> = Promise.resolve();

  protected constructor(
    protected readonly logger: Logger,
    private readonly options: { everyMs: number; failedEvent: string },
  ) {}

  protected abstract run(): Promise<void>;

  /** Not awaited: the server does not have to wait for it. */
  onApplicationBootstrap(): void {
    this.startRound();
  }

  /** Lets the current round finish, so that its result is saved before the database closes. */
  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.round;
  }

  private startRound(): void {
    this.round = this.run()
      .catch((err: unknown) => {
        this.logger.error({ event: this.options.failedEvent, err }, 'Background job failed');
      })
      .then(() => {
        if (this.stopped) return;
        this.timer = setTimeout(() => this.startRound(), this.options.everyMs).unref();
      });
  }
}
