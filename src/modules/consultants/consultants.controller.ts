import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiJson, ApiZodBody } from '../../openapi/decorators.ts';
import { applicationSchema, type ApplicationInput } from './consultants.schemas.ts';
import { ConsultantsService } from './consultants.service.ts';

/** Customer-facing: apply to become a consultant and see my own applications. */
@ApiTags('Consultant applications')
@Controller('consultant-applications')
export class ConsultantsController {
  constructor(private readonly consultants: ConsultantsService) {}

  @Post()
  @RequirePermission('consultant_application:create')
  @ApiOperation({
    summary: 'Apply to become a consultant',
    description: 'Role required: `customer`. Only one pending application per user.',
  })
  @ApiZodBody(applicationSchema, {
    headline: 'Career coach for engineers',
    bio: 'Ten years of experience coaching engineers through interviews and promotions.',
  })
  @ApiJson(201, 'ApplicationEnvelope', 'Application submitted (status pending)')
  @ApiErrors(400, 409)
  async apply(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(applicationSchema)) input: ApplicationInput,
  ) {
    return { application: await this.consultants.apply(user.id, input) };
  }

  @Get('mine')
  @RequirePermission('consultant_application:read_own')
  @ApiOperation({ summary: 'My applications' })
  @ApiJson(200, 'ApplicationList', 'My applications, newest first')
  async listMine(@CurrentUser() user: AuthUser) {
    return { applications: await this.consultants.listForUser(user.id) };
  }
}
