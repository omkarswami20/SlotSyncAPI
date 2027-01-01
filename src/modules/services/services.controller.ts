import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ENV, type Env } from '../../config/env.ts';
import { ApiErrors, ApiIdParam, ApiJson, ApiZodBody } from '../../openapi/decorators.ts';
import {
  createServiceSchema,
  serviceIdParam,
  updateServiceSchema,
  type CreateServiceInput,
  type ServiceIdParam,
  type UpdateServiceInput,
} from './services.schemas.ts';
import { ServicesService } from './services.service.ts';

@ApiTags('Services')
@Controller('services')
export class ServicesController {
  constructor(
    private readonly services: ServicesService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Browse: consultants that can be booked, with their services. */
  @Get('catalog')
  @RequirePermission('catalog:read')
  @ApiOperation({ summary: 'Browse consultants and their active services' })
  @ApiJson(200, 'Catalog', 'Consultants that can be booked')
  async catalog() {
    return { consultants: await this.services.catalog() };
  }

  @Get('mine')
  @RequirePermission('service:manage')
  @ApiOperation({ summary: 'My services (consultant)' })
  @ApiJson(200, 'ServiceList', 'Services, including deactivated ones')
  async listMine(@CurrentUser() user: AuthUser) {
    return {
      services: await this.services.listMine(user.id),
      // The rate is sent so the consultant's screen never has its own copy of it.
      commissionPercent: this.env.PLATFORM_COMMISSION_PERCENT,
    };
  }

  @Post()
  @RequirePermission('service:manage')
  @ApiOperation({
    summary: 'Create a service (consultant)',
    description: 'Duration is 15-240 minutes in steps of 5. At most 20 active services.',
  })
  @ApiZodBody(createServiceSchema, { name: 'Career strategy call', durationMinutes: 60 })
  @ApiJson(201, 'ServiceEnvelope', 'Created')
  @ApiErrors(400, 409)
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createServiceSchema)) input: CreateServiceInput,
  ) {
    return { service: await this.services.create(user.id, input) };
  }

  @Patch(':id')
  @RequirePermission('service:manage')
  @ApiOperation({
    summary: 'Edit a service (consultant)',
    description:
      'Send the fields to change. Sessions that are already booked keep their length and fee, and show the new name. Somebody who books with the old fee on their screen gets `409 PRICE_CHANGED`.',
  })
  @ApiIdParam()
  @ApiZodBody(updateServiceSchema, { name: 'Career strategy call', priceInr: 1500 })
  @ApiJson(200, 'ServiceEnvelope', 'Changed')
  @ApiErrors(400, 404)
  async update(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(serviceIdParam)) { id }: ServiceIdParam,
    @Body(new ZodValidationPipe(updateServiceSchema)) input: UpdateServiceInput,
  ) {
    return { service: await this.services.update(user.id, id, input) };
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('service:manage')
  @ApiOperation({
    summary: 'Deactivate a service (consultant)',
    description: 'Existing bookings stay valid. No new bookings can be made.',
  })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'Deactivated' })
  @ApiErrors(400, 404)
  async deactivate(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(serviceIdParam)) { id }: ServiceIdParam,
  ): Promise<void> {
    await this.services.deactivate(user.id, id);
  }
}
