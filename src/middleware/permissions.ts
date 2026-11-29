import type { RequestHandler } from 'express';
import { forbidden, unauthorized } from '../lib/errors.ts';
import type { Role } from '../lib/types.ts';

export type Permission =
  | 'me:read'
  | 'me:update'
  | 'password:change'
  | 'consultant_application:create'
  | 'consultant_application:read_own'
  | 'consultant_application:review'
  | 'users:list'
  | 'users:suspend'
  | 'users:manage_roles';

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  customer: [
    'me:read',
    'me:update',
    'password:change',
    'consultant_application:create',
    'consultant_application:read_own',
  ],
  consultant: ['me:read', 'me:update', 'password:change', 'consultant_application:read_own'],
  admin: [
    'me:read',
    'me:update',
    'password:change',
    'consultant_application:review',
    'users:list',
    'users:suspend',
    'users:manage_roles',
  ],
};

export function can(roles: readonly Role[], permission: Permission): boolean {
  return roles.some((role) => ROLE_PERMISSIONS[role].includes(permission));
}

/** Must run after requireAuth. 401 if not logged in, 403 if the role lacks the permission. */
export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!can(req.user.roles, permission)) return next(forbidden());
    next();
  };
}
