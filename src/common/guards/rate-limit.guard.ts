import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { ENV, type Env } from '../../config/env.ts';
import { RATE_LIMIT_KEY } from '../decorators/rate-limit.decorator.ts';
import { createLimiters, type LimiterName, type Limiters } from '../rate-limiters.ts';

/**
 * Runs express-rate-limit as a guard, so that it can sit between the login check and the
 * permission check. @nestjs/throttler was not used because it counts every request before it is
 * handled, and only failed logins may count.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly limiters: Limiters;

  constructor(
    private readonly reflector: Reflector,
    @Inject(ENV) env: Env,
  ) {
    this.limiters = createLimiters(env.NODE_ENV !== 'test');
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const name = this.reflector.get<LimiterName | undefined>(RATE_LIMIT_KEY, context.getHandler());
    if (!name) return true;
    const http = context.switchToHttp();
    for (const limiter of this.limiters[name]) {
      await new Promise<void>((resolve, reject) => {
        void limiter(http.getRequest<Request>(), http.getResponse<Response>(), (err) =>
          err ? reject(err) : resolve(),
        );
      });
    }
    return true;
  }
}
