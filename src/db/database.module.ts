import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Logger } from 'pino';
import { ENV, type Env } from '../config/env.ts';
import { LOGGER } from '../logging/logger.ts';
import { createDb, DB, type Db } from './client.ts';
import { runMigrations } from './migrate.ts';

/** One database client for the whole app. It is handed out only after the migrations have run. */
@Global()
@Module({
  providers: [
    {
      provide: DB,
      inject: [ENV, LOGGER],
      useFactory: async (env: Env, logger: Logger): Promise<Db> => {
        const db = createDb(env);
        const applied = await runMigrations(db);
        if (applied.length > 0) {
          logger.info({ event: 'db.migrated' }, `Applied migrations: ${applied.join(', ')}`);
        }
        return db;
      },
    },
  ],
  exports: [DB],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Nest calls this after the HTTP server has closed, so no request still needs the database. */
  onApplicationShutdown(): void {
    this.db.close();
  }
}
