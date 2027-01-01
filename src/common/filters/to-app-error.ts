import { AppError, type ErrorCode } from '../errors.ts';

/** Reads a property of something unknown that was thrown. */
const prop = (value: unknown, key: string): unknown =>
  value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;

/** Fallbacks for errors thrown by Nest, Express or a middleware, which only carry a status. */
const BY_STATUS: Record<number, [ErrorCode, string]> = {
  400: ['BAD_REQUEST', 'The request could not be understood.'],
  401: ['UNAUTHENTICATED', 'Authentication required.'],
  403: ['FORBIDDEN', 'You do not have permission to do that.'],
  404: ['NOT_FOUND', 'Resource not found.'],
  413: ['PAYLOAD_TOO_LARGE', 'Request body is too large.'],
  415: ['UNSUPPORTED_MEDIA_TYPE', 'Send the request body as JSON.'],
  429: ['RATE_LIMITED', 'Too many requests. Please try again later.'],
  503: ['SERVICE_UNAVAILABLE', 'The service is not available right now. Please try again.'],
};

/** The database is busy or cannot be reached: worth trying again, unlike a bug. */
function isDatabaseOutage(error: unknown): boolean {
  // A database server that cannot be reached at all is a bare "fetch failed" from the client. The
  // other outgoing calls, to the AI provider and for notifications, handle their own errors.
  if (error instanceof TypeError && error.message === 'fetch failed') return true;
  if (prop(error, 'name') !== 'LibsqlError') return false;
  const code = String(prop(error, 'code') ?? '');
  // A remote (Turso) client reports network trouble and 5xx replies with these codes.
  return /^(SQLITE_(BUSY|LOCKED|CANTOPEN|IOERR)|HRANA_|SERVER_ERROR)/.test(code);
}

/**
 * The AppError for anything that was thrown, or null when it is not a known kind of failure
 * (a bug): the filter logs that one and answers 500.
 */
export function toAppError(exception: unknown): AppError | null {
  if (exception instanceof AppError) return exception;

  // Nest wraps errors of the JSON body parser and keeps the original as `cause`.
  const cause = prop(exception, 'cause') ?? exception;
  if (prop(cause, 'type') === 'entity.parse.failed') {
    return new AppError('INVALID_JSON', 'Request body is not valid JSON.');
  }
  if (isDatabaseOutage(exception) || isDatabaseOutage(cause)) {
    return new AppError(
      'SERVICE_UNAVAILABLE',
      'The service is busy right now. Please try again in a moment.',
    );
  }
  // A path like /services/%FF cannot be decoded.
  if (exception instanceof URIError || cause instanceof URIError) {
    return new AppError('BAD_REQUEST', 'The address of this request is not valid.');
  }
  const status = Number(prop(exception, 'status') ?? prop(exception, 'statusCode'));
  const known = BY_STATUS[status] ?? (status >= 400 && status < 500 ? BY_STATUS[400] : undefined);
  return known ? new AppError(...known) : null;
}
