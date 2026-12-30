import { SetMetadata } from '@nestjs/common';
import type { LimiterName } from '../rate-limiters.ts';

export const RATE_LIMIT_KEY = 'rateLimit';

/** Applies one of the limiters in rate-limiters.ts to a route. */
export const RateLimit = (limiter: LimiterName) => SetMetadata(RATE_LIMIT_KEY, limiter);
