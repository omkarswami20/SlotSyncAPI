import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import { ApiErrors } from '../../openapi/decorators.ts';
import type { Permission } from '../permissions.ts';

export const PERMISSION_KEY = 'permission';

/** The permission a role needs for this route. Also documents the login, the 401 and the 403. */
export const RequirePermission = (permission: Permission) =>
  applyDecorators(
    SetMetadata(PERMISSION_KEY, permission),
    ApiCookieAuth('cookieAuth'),
    ApiErrors(401, 403),
  );
