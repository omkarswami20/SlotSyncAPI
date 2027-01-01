import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiJson, ApiZodQuery } from '../../openapi/decorators.ts';
import { earningsQuery, type EarningsQuery } from './earnings.schemas.ts';
import { EarningsService } from './earnings.service.ts';

@ApiTags('Earnings')
@Controller('consultants/me')
export class EarningsController {
  constructor(private readonly earnings: EarningsService) {}

  @Get('earnings')
  @RequirePermission('earnings:read_own')
  @ApiOperation({
    summary: 'My earnings in one year (consultant)',
    description:
      'Earned: confirmed sessions that have ended. A session belongs to the month in which it starts in your time zone. Sessions still to come are counted separately.',
  })
  @ApiZodQuery(earningsQuery)
  @ApiJson(200, 'EarningsSummary', 'Totals, by month and by service')
  @ApiErrors(400)
  summary(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(earningsQuery)) { year }: EarningsQuery,
  ) {
    return this.earnings.summary(user.id, year);
  }

  @Get('earnings.csv')
  @RequirePermission('earnings:read_own')
  @ApiOperation({
    summary: 'My earnings as a spreadsheet file (consultant)',
    description:
      'One line per session that took place. Text that looks like a formula is disarmed.',
  })
  @ApiZodQuery(earningsQuery)
  @ApiOkResponse({
    description: 'A CSV file',
    content: { 'text/csv': { schema: { type: 'string' } } },
  })
  @ApiErrors(400)
  async csv(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(earningsQuery)) query: EarningsQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { year, text } = await this.earnings.csv(user.id, query.year);
    res.attachment(`slotsync-earnings-${year}.csv`).type('text/csv; charset=utf-8');
    return text;
  }
}
