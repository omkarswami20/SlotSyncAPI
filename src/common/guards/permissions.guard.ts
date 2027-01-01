import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PUBLIC_KEY } from '../decorators/public.decorator.ts';
import { PERMISSION_KEY } from '../decorators/require-permission.decorator.ts';
import { forbidden, unauthorized } from '../errors.ts';
import { can, type Permission } from '../permissions.ts';

/**
 * Runs after SessionAuthGuard: 403 if none of the user's roles has the route's permission. A route that
 * names no permission and is not @Public() is refused for everybody, so a forgotten line opens nothing.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const route = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(PUBLIC_KEY, route)) return true;
    const permission = this.reflector.get<Permission | undefined>(
      PERMISSION_KEY,
      context.getHandler(),
    );
    const { user } = context.switchToHttp().getRequest<Request>();
    if (!user) throw unauthorized();
    if (!permission || !can(user.roles, permission)) throw forbidden();
    return true;
  }
}
