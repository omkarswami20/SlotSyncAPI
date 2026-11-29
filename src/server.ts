import { pino } from 'pino';
import { createApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { createDb } from './db/client.ts';
import { runMigrations } from './db/migrate.ts';

const env = loadEnv();
const logger = pino({
  level: env.LOG_LEVEL,
  redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
  ...(env.NODE_ENV === 'development'
    ? {
        transport: {
          target: 'pino-pretty',
          // Dev: one line per request. Request details stay in the JSON logs used in production.
          options: { colorize: true, ignore: 'pid,hostname,req,res,responseTime' },
        },
      }
    : {}),
});

const db = createDb(env);
const applied = await runMigrations(db);
if (applied.length > 0) logger.info({ applied }, 'Applied migrations');

const app = createApp({ db, env, logger });

const server = app.listen(env.PORT, (error) => {
  if (error) {
    logger.fatal({ err: error }, 'Failed to start server');
    process.exit(1);
  }
  logger.info(`SlotSync listening on http://localhost:${env.PORT}`);
});

// Graceful shutdown: stop accepting connections, finish in-flight requests, close the DB.
function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
