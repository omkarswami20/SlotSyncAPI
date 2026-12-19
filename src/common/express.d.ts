import type { AuthUser } from './types.ts';

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
    user?: AuthUser;
    sessionHash?: string;
  }
}
