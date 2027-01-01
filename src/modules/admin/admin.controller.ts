import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.ts';
import { RequestId } from '../../common/decorators/request-id.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import {
  ApiErrors,
  ApiIdParam,
  ApiJson,
  ApiZodBody,
  ApiZodQuery,
} from '../../openapi/decorators.ts';
import {
  applicationsQuery,
  failedNotificationsQuery,
  idParam,
  listUsersQuery,
  rejectSchema,
  statsQuery,
  type ApplicationsQuery,
  type FailedNotificationsQuery,
  type IdParam,
  type ListUsersQuery,
  type RejectInput,
  type StatsQuery,
} from './admin.schemas.ts';
import { AdminService } from './admin.service.ts';

@ApiTags('Admin')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  @RequirePermission('users:list')
  @ApiOperation({ summary: 'List users', description: 'Role required: `admin`.' })
  @ApiZodQuery(listUsersQuery)
  @ApiJson(200, 'UsersPage', 'A page of users (never includes password hashes)')
  @ApiErrors(400)
  listUsers(@Query(new ZodValidationPipe(listUsersQuery)) { page, limit }: ListUsersQuery) {
    return this.admin.listUsers(page, limit);
  }

  @Post('users/:id/suspend')
  @HttpCode(204)
  @RequirePermission('users:suspend')
  @ApiOperation({
    summary: 'Suspend a user',
    description:
      'Blocks login and immediately revokes every session of that user. Their future bookings, given and booked, are cancelled with a reason that the other person can see; unsuspending does not bring them back. You cannot suspend yourself or the last active admin.',
  })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'User suspended' })
  @ApiErrors(400, 404, 409)
  async suspend(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(idParam)) { id }: IdParam,
    @RequestId() requestId: string,
  ): Promise<void> {
    await this.admin.suspend({ id: user.id, requestId }, id);
  }

  @Post('users/:id/unsuspend')
  @HttpCode(204)
  @RequirePermission('users:suspend')
  @ApiOperation({ summary: 'Reactivate a user' })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'User reactivated' })
  @ApiErrors(400, 404)
  async unsuspend(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(idParam)) { id }: IdParam,
    @RequestId() requestId: string,
  ): Promise<void> {
    await this.admin.unsuspend({ id: user.id, requestId }, id);
  }

  @Get('consultant-applications')
  @RequirePermission('consultant_application:review')
  @ApiOperation({ summary: 'List consultant applications' })
  @ApiZodQuery(applicationsQuery)
  @ApiJson(200, 'ApplicationList', 'Applications, newest first')
  @ApiErrors(400)
  async listApplications(
    @Query(new ZodValidationPipe(applicationsQuery)) { status }: ApplicationsQuery,
  ) {
    return { applications: await this.admin.listApplications(status) };
  }

  @Post('consultant-applications/:id/approve')
  @HttpCode(204)
  @RequirePermission('consultant_application:review')
  @ApiOperation({
    summary: 'Approve an application',
    description: 'Marks it approved and grants the `consultant` role in one atomic transaction.',
  })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'Approved, role granted' })
  @ApiErrors(400, 404, 409)
  async approve(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(idParam)) { id }: IdParam,
    @RequestId() requestId: string,
  ): Promise<void> {
    await this.admin.approveApplication({ id: user.id, requestId }, id);
  }

  @Post('consultant-applications/:id/reject')
  @HttpCode(204)
  @RequirePermission('consultant_application:review')
  @ApiOperation({
    summary: 'Reject an application',
    description: 'The applicant sees the reason.',
  })
  @ApiIdParam()
  @ApiZodBody(rejectSchema, { reason: 'Please tell us more about your experience.' })
  @ApiNoContentResponse({ description: 'Rejected' })
  @ApiErrors(400, 404, 409)
  async reject(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(idParam)) { id }: IdParam,
    @RequestId() requestId: string,
    @Body(new ZodValidationPipe(rejectSchema)) body: RejectInput,
  ): Promise<void> {
    await this.admin.rejectApplication({ id: user.id, requestId }, id, body?.reason || null);
  }

  @Get('notifications/failed')
  @RequirePermission('notification:manage_failed')
  @RateLimit('notifications')
  @ApiOperation({
    summary: 'List notifications whose email could not be delivered',
    description: 'They were tried several times. The person still sees the message in the app.',
  })
  @ApiZodQuery(failedNotificationsQuery)
  @ApiJson(200, 'AdminNotificationsPage', 'One page, newest first')
  @ApiErrors(400, 429, 503)
  listFailedNotifications(
    @Query(new ZodValidationPipe(failedNotificationsQuery)) query: FailedNotificationsQuery,
    @RequestId() requestId: string,
  ) {
    return this.admin.listFailedNotifications(query, requestId);
  }

  @Get('notifications/stats')
  @RequirePermission('notification:manage_failed')
  @RateLimit('notifications')
  @ApiOperation({
    summary: 'How well emails are delivered',
    description:
      '`sent`, `failed`, `skipped` and `retried` are about the period. `waiting` is what should have been sent by now and is not.',
  })
  @ApiZodQuery(statsQuery)
  @ApiJson(200, 'NotificationStats', 'Numbers of the period')
  @ApiErrors(400, 429, 503)
  notificationStats(
    @Query(new ZodValidationPipe(statsQuery)) query: StatsQuery,
    @RequestId() requestId: string,
  ) {
    return this.admin.notificationStats(query, requestId);
  }

  @Post('notifications/:id/retry')
  @HttpCode(202)
  @RequirePermission('notification:manage_failed')
  @RateLimit('notifications')
  @ApiOperation({
    summary: 'Try a failed notification again',
    description: '`409 NOT_FAILED` if it is not in the failed state any more.',
  })
  @ApiIdParam()
  @ApiJson(202, 'AdminNotificationEnvelope', 'Waiting for delivery again')
  @ApiErrors(400, 404, 409, 429, 503)
  async retryNotification(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(idParam)) { id }: IdParam,
    @RequestId() requestId: string,
  ) {
    return { notification: await this.admin.retryNotification({ id: user.id, requestId }, id) };
  }
}
