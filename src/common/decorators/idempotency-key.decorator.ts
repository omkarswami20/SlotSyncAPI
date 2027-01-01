import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/** The Idempotency-Key header. Unlike Nest's own @Headers(), it can be checked by a pipe. */
export const IdempotencyKey = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<Request>().get('idempotency-key'),
);
