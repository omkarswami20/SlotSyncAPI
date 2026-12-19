import { pino } from 'pino';
import { createApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { createDb } from './db/client.ts';
import { runMigrations } from './db/migrate.ts';
import { modules } from './modules/index.ts';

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
if (applied.length > 0) logger.info(`Applied migrations: ${applied.join(', ')}`);

const { app, startJobs } = createApp({ db, env, logger, modules });

const stopJobs = startJobs();

const server = app.listen(env.PORT, (error) => {
  if (error) {
    logger.fatal({ err: error }, 'Failed to start server');
    process.exit(1);
  }
  const base = `http://localhost:${env.PORT}`;
  const dbKind = env.TURSO_DATABASE_URL.startsWith('file:')
    ? 'local SQLite file'
    : 'Turso (remote)';
  logger.info(`SlotSync API ready (${env.NODE_ENV}) on ${base}`);
  if (env.DOCS_ENABLED) {
    logger.info(`Swagger docs:  ${base}/docs`);
    logger.info(`OpenAPI JSON:  ${base}/openapi.json`);
  }
  logger.info(`Health check:  ${base}/health`);
  logger.info(`Database:      ${dbKind}`);
  logger.info(`CORS origins:  ${env.CORS_ORIGINS || '(none, same-origin only)'}`);
});

// Graceful shutdown: stop accepting connections, finish in-flight requests, close the DB.
function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down');
  stopJobs();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
