import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentSessionHash, CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiZodQuery } from '../../openapi/decorators.ts';
import { liveQuery, type LiveQuery } from './live.schemas.ts';
import { LiveService } from './live.service.ts';

@ApiTags('Live updates')
@Controller('live')
export class LiveController {
  constructor(private readonly live: LiveService) {}

  @Get()
  @RequirePermission('me:read')
  @RateLimit('live')
  @ApiOperation({
    summary: 'Hear when something you look at has changed (Server-Sent Events)',
    description: [
      'Each event is a hint to load something again. It never holds the change itself or says who made it.',
      '',
      '- `ready` `{userId}`: at every connection. Load everything again, something may have been missed.',
      "- `slots` `{consultantId}`: that consultant's free times.",
      '- `bookings` `{bookingId}`: your bookings.',
      '- `notifications`, `waitlist`, `account` `{}`: those of yours.',
      '- `end` `{reason}`: `session_ended` (log in again) or `server_stopping` (the browser reconnects).',
      '',
      'At most 4 streams per person (`429`). A stream ends with its login session.',
    ].join('\n'),
  })
  @ApiZodQuery(liveQuery)
  @ApiOkResponse({
    description: 'A stream that stays open',
    content: {
      'text/event-stream': {
        schema: { type: 'string' },
        example: 'event: slots\ndata: {"consultantId":"00000000-0000-4000-8000-000000000000"}\n\n',
      },
    },
  })
  @ApiErrors(400, 404, 429, 503)
  open(
    @CurrentUser() user: AuthUser,
    @CurrentSessionHash() sessionHash: string,
    @Query(new ZodValidationPipe(liveQuery)) { consultantId }: LiveQuery,
    @Res() res: Response,
  ): Promise<void> {
    return this.live.open(res, user, sessionHash, consultantId);
  }
}
