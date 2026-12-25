import type { RequestHandler } from 'express';
import { forbidden, unauthorized } from '../errors.ts';
import type { Role } from '../types.ts';

export type Permission =
  | 'me:read'
  | 'me:update'
  | 'password:change'
  | 'consultant_application:create'
  | 'consultant_application:read_own'
  | 'consultant_application:review'
  | 'users:list'
  | 'users:suspend'
  | 'users:manage_roles'
  | 'catalog:read'
  | 'service:manage'
  | 'availability:manage'
  | 'booking:create'
  | 'booking:read_own'
  | 'booking:cancel'
  | 'earnings:read';

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  customer: [
    'me:read',
    'me:update',
    'password:change',
    'consultant_application:create',
    'consultant_application:read_own',
    'catalog:read',
    'booking:create',
    'booking:read_own',
    'booking:cancel',
  ],
  // Waiting for approval: only their own account and application.
  applicant: [
    'me:read',
    'me:update',
    'password:change',
    'consultant_application:create',
    'consultant_application:read_own',
  ],
  consultant: [
    'me:read',
    'me:update',
    'password:change',
    'consultant_application:read_own',
    'service:manage',
    'availability:manage',
    // No booking:create or catalog:read: booking needs a customer account.
    'booking:read_own',
    'booking:cancel',
  ],
  admin: [
    'me:read',
    'me:update',
    'password:change',
    'consultant_application:review',
    'users:list',
    'users:suspend',
    'users:manage_roles',
    'earnings:read',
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
