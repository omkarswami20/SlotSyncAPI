import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PUBLIC_KEY } from '../../common/decorators/public.decorator.ts';
import { forbidden, unauthorized } from '../../common/errors.ts';
import { AuthService } from './auth.service.ts';
import { SESSION_COOKIE } from './session-cookie.ts';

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

    req.user = session.user;
    req.sessionHash = session.hash;
    return true;
  }
}
