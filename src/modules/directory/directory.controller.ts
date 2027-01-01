import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { Public } from '../../common/decorators/public.decorator.ts';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import { uuidParam, type UuidParam } from '../../common/schemas.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiIdParam, ApiJson, ApiZodQuery } from '../../openapi/decorators.ts';
import { searchQuery, type SearchQuery } from './directory.schemas.ts';
import { DirectoryService } from './directory.service.ts';

@ApiTags('Consultants')
@Controller('consultants')
export class DirectoryController {
  constructor(private readonly directory: DirectoryService) {}

  @Get()
  @RequirePermission('catalog:read')
  @ApiOperation({
    summary: 'Search consultants that can be booked',
    description:
      'Filters apply to single services: a consultant appears when at least one service matches all of them, with only the matching services. You are left out yourself.',
  })
  @ApiZodQuery(searchQuery)
  @ApiJson(200, 'ConsultantsPage', 'One page of consultants')
  @ApiErrors(400)
  search(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(searchQuery)) query: SearchQuery,
  ) {
    return this.directory.search(user.id, query);
  }

  @Get(':id')
  @Public()
  @RateLimit('publicPages')
  @ApiOperation({
    summary: 'Public profile of a consultant',
    description:
      'No login needed, so the link can be shared. `404` for a suspended consultant or one without an active service.',
  })
  @ApiIdParam()
  @ApiJson(200, 'ConsultantEnvelope', 'Name, headline, bio and services. Never an email address')
  @ApiErrors(400, 404, 429)
  async publicProfile(@Param(new ZodValidationPipe(uuidParam)) { id }: UuidParam) {
    return { consultant: await this.directory.publicProfile(id) };
  }
}
