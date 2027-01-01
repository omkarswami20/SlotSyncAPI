import { Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import { uuidParam, type UuidParam } from '../../common/schemas.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiIdParam, ApiJson } from '../../openapi/decorators.ts';
import { FavouritesService } from './favourites.service.ts';

/** The list itself is `GET /consultants?favourites=true`. */
@ApiTags('Consultants')
@Controller('consultants/:id/favourite')
export class FavouritesController {
  constructor(private readonly favourites: FavouritesService) {}

  @Get()
  @RequirePermission('favourite:manage')
  @ApiOperation({ summary: 'Did I save this consultant?' })
  @ApiIdParam()
  @ApiJson(200, 'FavouriteState', 'Saved or not')
  @ApiErrors(400)
  async read(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(uuidParam)) { id }: UuidParam,
  ) {
    return { favourite: await this.favourites.has(user.id, id) };
  }

  @Put()
  @HttpCode(204)
  @RequirePermission('favourite:manage')
  @ApiOperation({
    summary: 'Save a consultant',
    description: 'Saving twice changes nothing. You cannot save yourself.',
  })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'Saved' })
  @ApiErrors(400, 404)
  async add(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(uuidParam)) { id }: UuidParam,
  ) {
    await this.favourites.add(user.id, id);
  }

  @Delete()
  @HttpCode(204)
  @RequirePermission('favourite:manage')
  @ApiOperation({
    summary: 'Remove a saved consultant',
    description: 'Also `204` if the consultant was not saved.',
  })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'Not saved any more' })
  @ApiErrors(400)
  async remove(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(uuidParam)) { id }: UuidParam,
  ) {
    await this.favourites.remove(user.id, id);
  }
}
