import type { RequestHandler } from 'express';
import { AppError } from '../errors.ts';

/**
 * A body that is not JSON would be ignored and then reported as "fields are missing". 415 names
 * the real problem. Requests without a body (such as cancel) pass.
 */
export const requireJson: RequestHandler = (req, _res, next) => {
  const hasBody =
    Number(req.get('content-length') ?? 0) > 0 || req.get('transfer-encoding') !== undefined;
  if (hasBody && !req.is('json')) {
    return next(new AppError('UNSUPPORTED_MEDIA_TYPE', 'Send the request body as JSON.'));
  }
  next();
};
