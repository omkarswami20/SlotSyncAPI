import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.ts';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import { uuidParam, type UuidParam } from '../../common/schemas.ts';
import { ApiErrors, ApiIdParam, ApiJson } from '../../openapi/decorators.ts';
import { DirectoryService } from './directory.service.ts';

@ApiTags('Consultants')
@Controller('consultants')
export class DirectoryController {
  constructor(private readonly directory: DirectoryService) {}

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
