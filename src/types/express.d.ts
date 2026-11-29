import type { AuthUser } from '../lib/types.ts';

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    user?: AuthUser;
    sessionHash?: string;
  }
}
