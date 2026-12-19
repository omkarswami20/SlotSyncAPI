import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import {
  loadModules,
  startJobs,
  type AppModule,
  type ModuleContext,
} from '../../src/core/plugin.ts';
import { Router } from 'express';

const base = {} as Omit<ModuleContext, 'provide' | 'use' | 'job'>;

describe('plugin loader', () => {
  it('mounts routers at their path, in order', () => {
    const mods: AppModule[] = [
      { name: 'a', path: '/a', setup: () => Router() },
      { name: 'b', setup: () => undefined },
    ];
    expect(loadModules(mods, base).mounted.map((m) => m.path)).toEqual(['/a']);
  });

  it('fails clearly when a module needs something that is not provided yet', () => {
    // @ts-expect-error "missing" is intentionally not a registered service key
    const mods: AppModule[] = [{ name: 'needy', setup: (ctx) => void ctx.use('missing') }];
    expect(() => loadModules(mods, base)).toThrow(/"needy" needs "missing"/);
  });

  it('rejects a router without a path', () => {
    expect(() => loadModules([{ name: 'x', setup: () => Router() }], base)).toThrow(/no path/);
  });

  it('runs jobs at startup, survives failures and can be stopped', async () => {
    vi.useFakeTimers();
    const run = vi.fn().mockRejectedValue(new Error('boom'));
    const stop = startJobs([{ name: 't', everyMs: 1000, run }], pino({ level: 'silent' }));
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2500);
    expect(run).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});
