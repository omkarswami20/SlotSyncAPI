import { z } from 'zod';
import { pageFields } from '../../common/schemas.ts';

export const AUDIT_ACTIONS = [
  'application.approved',
  'application.rejected',
  'user.suspended',
  'user.unsuspended',
  'email.retried',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

const moment = z.iso.datetime({ offset: true }).optional();

export const auditQuery = z.object({
  action: z.enum(AUDIT_ACTIONS).optional(),
  from: moment.describe('Entries from this moment on'),
  to: moment.describe('Entries before this moment'),
  ...pageFields,
});

export type AuditQuery = z.output<typeof auditQuery>;
