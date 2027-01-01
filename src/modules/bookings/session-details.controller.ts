import { Body, Controller, Param, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiIdParam, ApiJson, ApiZodBody } from '../../openapi/decorators.ts';
import {
  agendaSchema,
  bookingIdParam,
  meetingLinkSchema,
  type AgendaInput,
  type BookingIdParam,
  type MeetingLinkInput,
} from './bookings.schemas.ts';
import { SessionDetailsService } from './session-details.service.ts';

const WHEN =
  'Until the session ends. `null` removes it. Only the two people of the booking see it.';

@ApiTags('Bookings')
@Controller('bookings/:id')
export class SessionDetailsController {
  constructor(private readonly details: SessionDetailsService) {}

  @Put('agenda')
  @RequirePermission('booking:details')
  @ApiOperation({
    summary: 'Say what I want to discuss (customer of the booking)',
    description: WHEN,
  })
  @ApiIdParam()
  @ApiZodBody(agendaSchema, { agenda: 'My CV, and how to prepare for a system design interview.' })
  @ApiJson(200, 'SessionDetails', 'Saved')
  @ApiErrors(400, 404)
  setAgenda(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(bookingIdParam)) { id }: BookingIdParam,
    @Body(new ZodValidationPipe(agendaSchema)) { agenda }: AgendaInput,
  ) {
    return this.details.setAgenda(user, id, agenda);
  }

  @Put('meeting-link')
  @RequirePermission('booking:details')
  @ApiOperation({
    summary: 'Set the link of the online meeting (consultant of the booking)',
    description: `${WHEN} Must start with https://.`,
  })
  @ApiIdParam()
  @ApiZodBody(meetingLinkSchema, { meetingLink: 'https://meet.example.com/abc-defg' })
  @ApiJson(200, 'SessionDetails', 'Saved')
  @ApiErrors(400, 404)
  setMeetingLink(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(bookingIdParam)) { id }: BookingIdParam,
    @Body(new ZodValidationPipe(meetingLinkSchema)) { meetingLink }: MeetingLinkInput,
  ) {
    return this.details.setMeetingLink(user, id, meetingLink);
  }
}
