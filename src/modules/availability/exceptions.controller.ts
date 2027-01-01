import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import { uuidParam, type UuidParam } from '../../common/schemas.ts';
import type { AuthUser } from '../../common/types.ts';
import {
  ApiErrors,
  ApiIdParam,
  ApiJson,
  ApiZodBody,
  ApiZodQuery,
} from '../../openapi/decorators.ts';
import { formatClock } from './availability.schemas.ts';
import {
  exceptionSchema,
  exceptionsQuery,
  type ExceptionInput,
  type ExceptionsQuery,
} from './exceptions.schemas.ts';
import { ExceptionsService, type ExceptionWithConflicts } from './exceptions.service.ts';

const present = (e: ExceptionWithConflicts) => ({
  id: e.id,
  date: e.date,
  hours: e.hours.map((h) => ({ start: formatClock(h.startMinute), end: formatClock(h.endMinute) })),
  conflicts: e.conflicts.map((c) => ({
    ...c,
    startAt: new Date(c.startAt).toISOString(),
    endAt: new Date(c.endAt).toISOString(),
  })),
});

@ApiTags('Availability')
@Controller('availability/exceptions')
export class ExceptionsController {
  constructor(private readonly exceptions: ExceptionsService) {}

  @Get()
  @RequirePermission('availability:manage')
  @ApiOperation({ summary: 'My days off and days with other hours, from today on (consultant)' })
  @ApiZodQuery(exceptionsQuery)
  @ApiJson(200, 'DayExceptionsPage', 'One page, soonest first')
  @ApiErrors(400)
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(exceptionsQuery)) query: ExceptionsQuery,
  ) {
    const { exceptions, ...page } = await this.exceptions.list(user.id, query);
    return { exceptions: exceptions.map(present), ...page };
  }

  @Post()
  @RequirePermission('availability:manage')
  @ApiOperation({
    summary: 'Block a day, or give it other hours (consultant)',
    description:
      'Replaces the weekly hours on one date, in your time zone, from today until 365 days ahead. An empty `hours` blocks the day. Saving the same date again replaces it. Sessions that were already booked stay; those outside the new hours are listed in `conflicts`. `409 SCHEDULE_NOT_SET` before you have set a time zone.',
  })
  @ApiZodBody(exceptionSchema, { date: '2027-03-15', hours: [{ start: '14:00', end: '18:00' }] })
  @ApiJson(201, 'DayExceptionEnvelope', 'Saved')
  @ApiErrors(400, 409)
  async save(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(exceptionSchema)) input: ExceptionInput,
  ) {
    return { exception: present(await this.exceptions.save(user.id, input)) };
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('availability:manage')
  @ApiOperation({ summary: 'Go back to the weekly hours on that day (consultant)' })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'Removed' })
  @ApiErrors(400, 404)
  async remove(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(uuidParam)) { id }: UuidParam,
  ): Promise<void> {
    await this.exceptions.remove(user.id, id);
  }
}
