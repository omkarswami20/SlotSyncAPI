import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { Logger } from 'pino';

/**
 * Background work that runs at startup and then again and again. The next round is planned only when
 * this one is over, so two never run at once. A failure is logged and never stops the server.
 */
export abstract class RepeatingJob implements OnApplicationBootstrap, OnModuleDestroy {
  protected stopped = false;
  private running = false;
  private wanted = false;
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

  /** Runs soon instead of at the planned time, or once more if it is running now. */
  protected wake(): void {
    this.wanted = true;
    if (this.running || this.stopped || !this.timer) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.startRound(), 0).unref();
  }

  /** Lets the current round finish, so that its result is saved before the database closes. */
  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.round;
  }

  private startRound(): void {
    this.running = true;
    this.wanted = false;
    this.round = this.run()
      .catch((err: unknown) => {
        this.logger.error({ event: this.options.failedEvent, err }, 'Background job failed');
      })
      .then(() => {
        this.running = false;
        if (this.stopped) return;
        const waitMs = this.wanted ? 0 : this.options.everyMs;
        this.timer = setTimeout(() => this.startRound(), waitMs).unref();
      });
  }
}
