import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiIdParam, ApiJson, ApiZodQuery } from '../../openapi/decorators.ts';
import {
  applicationsQuery,
  idParam,
  listUsersQuery,
  type ApplicationsQuery,
  type IdParam,
  type ListUsersQuery,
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
      'Blocks login and immediately revokes every session of that user. If the user is a consultant, their future bookings are cancelled with a reason that the customer can see; unsuspending does not bring them back. You cannot suspend yourself or the last active admin.',
  })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'User suspended' })
  @ApiErrors(400, 404, 409)
  async suspend(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(idParam)) { id }: IdParam,
  ): Promise<void> {
    await this.admin.suspend(user.id, id);
  }

  @Post('users/:id/unsuspend')
  @HttpCode(204)
  @RequirePermission('users:suspend')
  @ApiOperation({ summary: 'Reactivate a user' })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'User reactivated' })
  @ApiErrors(400, 404)
  async unsuspend(@Param(new ZodValidationPipe(idParam)) { id }: IdParam): Promise<void> {
    await this.admin.unsuspend(id);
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
  ): Promise<void> {
    await this.admin.approveApplication(user.id, id);
  }

  @Post('consultant-applications/:id/reject')
  @HttpCode(204)
  @RequirePermission('consultant_application:review')
  @ApiOperation({ summary: 'Reject an application' })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'Rejected' })
  @ApiErrors(400, 404, 409)
  async reject(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(idParam)) { id }: IdParam,
  ): Promise<void> {
    await this.admin.rejectApplication(user.id, id);
  }
}
