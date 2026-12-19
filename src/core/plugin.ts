import type { Router } from 'express';
import type { Logger } from 'pino';
import type { Env } from '../config/env.ts';
import type { Db } from '../db/client.ts';
import type { createLimiters } from '../common/middleware/rateLimit.ts';

/**
 * Registry of things modules share with each other (repositories, services, middleware).
 * Each module adds its own entries with `declare module` in its index.ts, so this file
 * never has to know about any feature.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Services {}

export interface ModuleContext {
  db: Db;
  env: Env;
  logger: Logger;
  isProduction: boolean;
  limiters: ReturnType<typeof createLimiters>;
  /** Publish something for modules that are set up after this one. */
  provide<K extends keyof Services>(key: K, value: Services[K]): void;
  /** Run fn once at startup and then every everyMs. Errors are logged, never crash the server. */
  job(name: string, everyMs: number, fn: () => Promise<void>): void;
  /** Get something another module provided. That module must be listed earlier. */
  use<K extends keyof Services>(key: K): Services[K];
}

/** A feature plugin. Each module's index.ts exports one of these. */
export interface AppModule {
  name: string;
  /** Where the returned router is mounted, under /api/v1. */
  path?: string;
  /** Build the module's parts. Return a router to expose HTTP routes. */
  setup(ctx: ModuleContext): Router | void;
}

type BaseContext = Omit<ModuleContext, 'provide' | 'use' | 'job'>;

export interface Job {
  name: string;
  everyMs: number;
  run: () => Promise<void>;
}

/** Runs every module's setup in order and returns the routers to mount. */
export function loadModules(
  modules: AppModule[],
  base: BaseContext,
): { mounted: { path: string; router: Router }[]; jobs: Job[] } {
  const registry = new Map<keyof Services, unknown>();
  let current = '';
  const jobs: Job[] = [];
  const ctx: ModuleContext = {
    ...base,
    job: (name, everyMs, run) => {
      jobs.push({ name: `${current}:${name}`, everyMs, run });
    },
    provide: (key, value) => {
      registry.set(key, value);
    },
    use: (key) => {
      if (!registry.has(key)) {
        throw new Error(
          `Module "${current}" needs "${String(key)}", but no earlier module provides it. Check module order.`,
        );
      }
      return registry.get(key) as never;
    },
  };

  const mounted: { path: string; router: Router }[] = [];
  for (const mod of modules) {
    current = mod.name;
    const router = mod.setup(ctx);
    if (router) {
      if (!mod.path) throw new Error(`Module "${mod.name}" returned a router but has no path.`);
      mounted.push({ path: mod.path, router });
    }
  }
  return { mounted, jobs };
}

/** Starts the jobs and returns a function that stops them. */
export function startJobs(jobs: Job[], logger: Logger): () => void {
  const timers = jobs.map((job) => {
    const run = () =>
      job
        .run()
        .catch((err: unknown) => logger.error({ err, job: job.name }, 'Background job failed'));
    void run();
    return setInterval(run, job.everyMs).unref();
  });
  return () => timers.forEach(clearInterval);
}
