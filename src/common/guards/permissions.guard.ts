import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PERMISSION_KEY } from '../decorators/require-permission.decorator.ts';
import { forbidden, unauthorized } from '../errors.ts';
import { can, type Permission } from '../permissions.ts';

/** Runs after SessionAuthGuard: 403 if none of the user's roles has the route's permission. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.get<Permission | undefined>(
      PERMISSION_KEY,
      context.getHandler(),
    );
    if (!permission) return true;
    const { user } = context.switchToHttp().getRequest<Request>();
    if (!user) throw unauthorized();
    if (!can(user.roles, permission)) throw forbidden();
    return true;
  }
}
