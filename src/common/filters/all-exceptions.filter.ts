import {
  Catch,
  Inject,
  NotFoundException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Logger } from 'pino';
import { LOGGER } from '../../logging/logger.ts';
import { Metrics } from '../../metrics/metrics.ts';
import { AppError, notFound } from '../errors.ts';
import { toAppError } from './to-app-error.ts';

/** Turns everything that is thrown into the one error format of this API. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly metrics: Metrics,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const { status, code, message, details } = this.resolve(exception, req);

    this.metrics.countError(code);
    if (code === 'SERVICE_UNAVAILABLE') res.setHeader('Retry-After', '2');
    res.status(status).json({ error: { code, message, details, requestId: req.requestId } });
  }

  private resolve(exception: unknown, req: Request): AppError {
    // Nest throws this when no route matches; our own code throws notFound().
    if (exception instanceof NotFoundException) {
      const path = req.path.replace(/^\/api(?=\/|$)/i, '') || '/';
      return notFound(`Route ${req.method} ${path} not found.`);
    }

    const known = toAppError(exception);
    // Our own AppErrors were logged, if needed, where they were thrown.
    if (!known || (known.status >= 500 && known !== exception)) {
      this.logger.error(
        { event: 'http.error', err: exception, correlationId: req.requestId },
        'Unhandled error',
      );
    }
    // Unexpected: tell the client nothing internal.
    return known ?? new AppError('INTERNAL_ERROR', 'Something went wrong.');
  }
}
