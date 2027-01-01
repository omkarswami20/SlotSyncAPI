import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiJson, ApiZodBody } from '../../openapi/decorators.ts';
import { formatClock, scheduleSchema, type ScheduleInput } from './availability.schemas.ts';
import { AvailabilityService, type Schedule } from './availability.service.ts';

const present = (schedule: Schedule) => ({
  timezone: schedule.timezone,
  rules: schedule.rules.map((r) => ({
    weekday: r.weekday,
    start: formatClock(r.startMinute),
    end: formatClock(r.endMinute),
  })),
});

@ApiTags('Availability')
@Controller('availability')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get('mine')
  @RequirePermission('availability:manage')
  @ApiOperation({ summary: 'My weekly schedule (consultant)' })
  @ApiJson(200, 'Schedule', 'Time zone and weekly rules (timezone is null until first set)')
  async getMine(@CurrentUser() user: AuthUser) {
    return present(await this.availability.getSchedule(user.id));
  }

  @Put('mine')
  @RequirePermission('availability:manage')
  @ApiOperation({
    summary: 'Replace my weekly schedule (consultant)',
    description:
      'Weekdays are 0 (Sunday) to 6. Times are local wall-clock `HH:MM` in `timezone`, so 09:00 stays 09:00 across daylight-saving changes. Rules of one weekday may not overlap.',
  })
  @ApiZodBody(scheduleSchema, {
    timezone: 'Asia/Kolkata',
    rules: [
      { weekday: 1, start: '09:00', end: '13:00' },
      { weekday: 3, start: '14:00', end: '18:00' },
    ],
  })
  @ApiJson(200, 'Schedule', 'Saved')
  @ApiErrors(400)
  async replaceMine(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(scheduleSchema)) input: ScheduleInput,
  ) {
    return present(await this.availability.setSchedule(user.id, input));
  }
}
