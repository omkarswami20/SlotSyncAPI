import type { Role } from './types.ts';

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
  | 'profile:manage'
  | 'booking:create'
  | 'booking:read_own'
  | 'booking:cancel'
  | 'booking:reschedule'
  | 'booking:details'
  | 'favourite:manage'
  | 'review:create'
  | 'notification:read_own'
  | 'notification:manage_failed'
  | 'audit:read'
  | 'earnings:read'
  | 'earnings:read_own';

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  customer: [
    'me:read',
    'me:update',
    'password:change',
    'notification:read_own',
    'consultant_application:create',
    'consultant_application:read_own',
    'catalog:read',
    'booking:create',
    'booking:read_own',
    'booking:cancel',
    'booking:reschedule',
    'booking:details',
    'favourite:manage',
    'review:create',
  ],
  // Waiting for approval: only their own account and application.
  applicant: [
    'me:read',
    'me:update',
    'password:change',
    'notification:read_own',
    'consultant_application:create',
    'consultant_application:read_own',
  ],
  consultant: [
    'me:read',
    'me:update',
    'password:change',
    'notification:read_own',
    'consultant_application:read_own',
    'service:manage',
    'availability:manage',
    'profile:manage',
    'earnings:read_own',
    // No booking:create or catalog:read: booking needs a customer account.
    'booking:read_own',
    'booking:cancel',
    'booking:reschedule',
    'booking:details',
  ],
  admin: [
    'me:read',
    'me:update',
    'password:change',
    'notification:read_own',
    'consultant_application:review',
    'users:list',
    'users:suspend',
    'users:manage_roles',
    'notification:manage_failed',
    'audit:read',
    'earnings:read',
  ],
};

export function can(roles: readonly Role[], permission: Permission): boolean {
  return roles.some((role) => ROLE_PERMISSIONS[role].includes(permission));
}
