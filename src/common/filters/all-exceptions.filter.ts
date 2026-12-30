import {
  Catch,
  HttpException,
  Inject,
  NotFoundException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Logger } from 'pino';
import { LOGGER } from '../../logging/logger.ts';
import { AppError, notFound } from '../errors.ts';

/** Turns everything that is thrown into the one error format of this API. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(@Inject(LOGGER) private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const { status, code, message, details } = this.toAppError(exception, req);
    http
      .getResponse<Response>()
      .status(status)
      .json({
        error: {
          code,
          message,
          details,
          // The rate limit reply has never had a request ID, and clients see the same body as before.
          requestId: code === 'RATE_LIMITED' ? undefined : req.requestId,
        },
      });
  }

  private toAppError(exception: unknown, req: Request): AppError {
    if (exception instanceof AppError) return exception;

    // Nest throws this when no route matches; our own code throws notFound().
    if (exception instanceof NotFoundException) {
      const path = req.path.replace(/^\/api(?=\/|$)/i, '') || '/';
      return notFound(`Route ${req.method} ${path} not found.`);
    }

    switch (bodyParserErrorType(exception)) {
      case 'entity.parse.failed':
        return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON.');
      case 'entity.too.large':
        return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
    }

    // Unexpected: log everything, tell the client nothing internal.
    this.logger.error({ err: exception, requestId: req.requestId }, 'Unhandled error');
    return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong.');
  }
}

/** Nest wraps errors of the JSON body parser in an HttpException and keeps the original as cause. */
function bodyParserErrorType(exception: unknown): unknown {
  const cause = exception instanceof HttpException ? exception.cause : null;
  return cause && typeof cause === 'object' && 'type' in cause ? cause.type : undefined;
}
