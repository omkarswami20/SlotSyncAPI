import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Logger } from 'pino';
import { AppModule } from './app.module.ts';
import { appOptions, configureApp } from './app.setup.ts';
import { ENV, type Env } from './config/env.ts';
import { LOGGER } from './logging/logger.ts';

const app = await NestFactory.create<NestExpressApplication>(AppModule, appOptions);
configureApp(app);

const env = app.get<Env>(ENV);
const logger = app.get<Logger>(LOGGER);
const startLog = logger.child({ event: 'server.started' });

try {
  await app.listen(env.PORT);
} catch (err) {
  logger.fatal({ event: 'server.failed', err }, 'Failed to start server');
  process.exit(1);
}

const base = `http://localhost:${env.PORT}`;
const dbKind = env.TURSO_DATABASE_URL.startsWith('file:') ? 'local SQLite file' : 'Turso (remote)';
startLog.info(`SlotSync API ready (${env.NODE_ENV}) on ${base}`);
if (env.DOCS_ENABLED) {
  startLog.info(`Swagger docs:  ${base}/docs`);
  startLog.info(`OpenAPI JSON:  ${base}/openapi.json`);
}
startLog.info(`Health check:  ${base}/health`);
startLog.info(`Database:      ${dbKind}`);
startLog.info(
  `Notifications: ${env.NOTIFICATIONS_URL && env.NOTIFICATIONS_API_KEY ? 'on' : 'off (not configured)'}`,
);
startLog.info(`CORS origins:  ${env.CORS_ORIGINS || '(none, same-origin only)'}`);

// Graceful shutdown: app.close() stops the jobs, stops accepting connections, finishes in-flight
// requests and closes the database. Not enableShutdownHooks(), because that has no time limit.
async function shutdown(signal: string): Promise<void> {
  logger.info({ event: 'server.stopping', signal }, 'Shutting down');
  setTimeout(() => process.exit(1), 10_000).unref();
  await app.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
