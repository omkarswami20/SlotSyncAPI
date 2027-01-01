import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiJson, ApiZodBody } from '../../openapi/decorators.ts';
import { profileSchema, type ProfileInput } from './directory.schemas.ts';
import { DirectoryService } from './directory.service.ts';

@ApiTags('Consultants')
@Controller('consultants/me/profile')
export class MyProfileController {
  constructor(private readonly directory: DirectoryService) {}

  @Get()
  @RequirePermission('profile:manage')
  @ApiOperation({
    summary: 'My public headline and bio (consultant)',
    description: 'The text of your approved application until you change it here.',
  })
  @ApiJson(200, 'ProfileEnvelope', 'My headline and bio')
  async read(@CurrentUser() user: AuthUser) {
    return { profile: await this.directory.ownProfile(user.id) };
  }

  @Put()
  @RequirePermission('profile:manage')
  @ApiOperation({ summary: 'Change my public headline and bio (consultant)' })
  @ApiZodBody(profileSchema, {
    headline: 'Career coach for engineers',
    bio: 'Ten years of experience coaching engineers through interviews and promotions.',
  })
  @ApiJson(200, 'ProfileEnvelope', 'Saved')
  @ApiErrors(400)
  async save(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(profileSchema)) input: ProfileInput,
  ) {
    return { profile: await this.directory.saveOwnProfile(user.id, input) };
  }
}
