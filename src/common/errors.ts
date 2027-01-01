/**
 * Every error code this API can send, with its HTTP status. One table, so that a code always has
 * the same status and the docs, the filter and the services cannot disagree.
 */
export const ERROR_STATUS = {
  // 400: the request itself is wrong
  VALIDATION_ERROR: 400,
  INVALID_JSON: 400,
  BAD_REQUEST: 400,
  WRONG_PASSWORD: 400,
  // 401: who are you?
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  // 403: known, but not allowed
  FORBIDDEN: 403,
  ACCOUNT_SUSPENDED: 403,
  // 404: does not exist, or is not yours
  NOT_FOUND: 404,
  // 409: valid, but it conflicts with the current state
  ACCOUNT_CHANGED: 409,
  EMAIL_TAKEN: 409,
  APPLICATION_PENDING: 409,
  ALREADY_REVIEWED: 409,
  TOO_MANY_SERVICES: 409,
  RULE_OVERLAP: 409,
  SCHEDULE_NOT_SET: 409,
  SLOT_TAKEN: 409,
  CUSTOMER_BUSY: 409,
  CANNOT_BOOK_SELF: 409,
  ALREADY_CANCELLED: 409,
  IDEMPOTENCY_CONFLICT: 409,
  SLOTS_AVAILABLE: 409,
  ALREADY_WAITING: 409,
  TOO_MANY_WAITLISTS: 409,
  PRICE_CHANGED: 409,
  CANNOT_SUSPEND_SELF: 409,
  LAST_ADMIN: 409,
  NOT_FAILED: 409,
  NOT_COMPLETED: 409,
  // 413 and 415: the body cannot be read
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  // 422: well formed, but not possible
  INVALID_SLOT: 422,
  DAY_NOT_BOOKABLE: 422,
  TOO_FAR_AHEAD: 422,
  TOO_SOON: 422,
  // 429: slow down (see the Retry-After header)
  RATE_LIMITED: 429,
  // 5xx: our side
  INTERNAL_ERROR: 500,
  AI_UNAVAILABLE: 502,
  AI_NOT_CONFIGURED: 503,
  NOTIFICATIONS_UNAVAILABLE: 503,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.status = ERROR_STATUS[code];
    this.code = code;
    this.details = details;
  }
}

/** The codes that answer 409, so conflict() cannot be called with a code of another status. */
type ConflictCode = {
  [C in ErrorCode]: (typeof ERROR_STATUS)[C] extends 409 ? C : never;
}[ErrorCode];

export const badRequest = (message: string, details?: unknown) =>
  new AppError('VALIDATION_ERROR', message, details);
export const unauthorized = (message = 'Authentication required.') =>
  new AppError('UNAUTHENTICATED', message);
export const forbidden = (message = 'You do not have permission to do that.') =>
  new AppError('FORBIDDEN', message);
export const notFound = (message = 'Resource not found.') => new AppError('NOT_FOUND', message);
export const conflict = (code: ConflictCode, message: string) => new AppError(code, message);
