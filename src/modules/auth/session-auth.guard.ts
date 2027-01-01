import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PUBLIC_KEY } from '../../common/decorators/public.decorator.ts';
import { conflict, forbidden, unauthorized } from '../../common/errors.ts';
import { AuthService } from './auth.service.ts';
import { SESSION_COOKIE } from './session-cookie.ts';

/**
 * The account a page was showing when it sent the request. All tabs of a browser share one cookie, so
 * after a login in another tab this page would otherwise act for the wrong person. It is a safety
 * check for honest clients, not a login: the cookie alone decides who somebody is.
 */
const SHOWN_ACCOUNT_HEADER = 'x-account-id';

/** Registered globally: every route needs a valid session cookie unless it is @Public(). */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const token = req.cookies[SESSION_COOKIE] as string | undefined;
    if (!token) throw unauthorized();

    const session = await this.auth.resolveSession(token);
    if (!session) throw unauthorized('Session expired. Please log in again.');
    if (session.user.status === 'suspended') throw forbidden('This account is suspended.');

    const shownAccount = req.get(SHOWN_ACCOUNT_HEADER);
    if (shownAccount && shownAccount !== session.user.id) {
      throw conflict(
        'ACCOUNT_CHANGED',
        'Another account is now logged in to this browser. Nothing was changed.',
      );
    }

    req.user = session.user;
    req.sessionHash = session.hash;
    return true;
  }
}
