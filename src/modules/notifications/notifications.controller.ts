import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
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
  notificationIdParam,
  notificationsQuery,
  preferencesSchema,
  type NotificationIdParam,
  type NotificationsQuery,
  type Preferences,
} from './notifications.schemas.ts';
import { NotificationsService } from './notifications.service.ts';

@ApiTags('Notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RequirePermission('notification:read_own')
  @RateLimit('notifications')
  @ApiOperation({
    summary: 'My notifications, newest first',
    description: 'Messages about your bookings. `unread` counts all of them, not only this page.',
  })
  @ApiZodQuery(notificationsQuery)
  @ApiJson(200, 'NotificationsPage', 'One page of notifications')
  @ApiErrors(400, 429, 503)
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(notificationsQuery)) query: NotificationsQuery,
    @RequestId() requestId: string,
  ) {
    return this.notifications.list(user.id, query, requestId);
  }

  @Get('preferences')
  @RequirePermission('notification:read_own')
  @RateLimit('notifications')
  @ApiOperation({ summary: 'Which emails I get' })
  @ApiJson(200, 'NotificationPreferences', 'My choice, or the default')
  @ApiErrors(429, 503)
  getPreferences(@CurrentUser() user: AuthUser, @RequestId() requestId: string) {
    return this.notifications.getPreferences(user.id, requestId);
  }

  @Put('preferences')
  @RequirePermission('notification:read_own')
  @RateLimit('notifications')
  @ApiOperation({
    summary: 'Switch reminder emails on or off',
    description:
      'Reminders still appear in the app. Confirmations, moves, cancellations and waitlist offers are always mailed.',
  })
  @ApiZodBody(preferencesSchema, { reminderEmails: false })
  @ApiJson(200, 'NotificationPreferences', 'Saved')
  @ApiErrors(400, 429, 503)
  setPreferences(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(preferencesSchema)) preferences: Preferences,
    @RequestId() requestId: string,
  ) {
    return this.notifications.setPreferences(user.id, preferences, requestId);
  }

  @Post('read-all')
  @HttpCode(200)
  @RequirePermission('notification:read_own')
  @RateLimit('notifications')
  @ApiOperation({ summary: 'Mark all my notifications as read' })
  @ApiJson(200, 'NotificationsUpdated', 'How many were unread')
  @ApiErrors(429, 503)
  markAllRead(@CurrentUser() user: AuthUser, @RequestId() requestId: string) {
    return this.notifications.markAllRead(user.id, requestId);
  }

  @Post(':id/read')
  @HttpCode(200)
  @RequirePermission('notification:read_own')
  @RateLimit('notifications')
  @ApiOperation({
    summary: 'Mark one notification as read',
    description: "Safe to repeat. Other people's notifications return 404.",
  })
  @ApiIdParam()
  @ApiJson(200, 'NotificationEnvelope', 'Read')
  @ApiErrors(400, 404, 429, 503)
  async markRead(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(notificationIdParam)) { id }: NotificationIdParam,
    @RequestId() requestId: string,
  ) {
    return { notification: await this.notifications.markRead(user.id, id, requestId) };
  }
}
