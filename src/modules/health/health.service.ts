import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { DB, type Db } from '../../db/client.ts';
import { LOGGER } from '../../logging/logger.ts';

@Injectable()
export class HealthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async isDatabaseReachable(): Promise<boolean> {
    try {
      await this.db.execute('SELECT 1');
      return true;
    } catch (err) {
      this.logger.error({ event: 'db.unreachable', err }, 'Readiness check failed');
      return false;
    }
  }
}
