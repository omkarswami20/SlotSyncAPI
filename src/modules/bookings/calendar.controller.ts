import { Controller, Get, Header, Inject, Param } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ApiErrors, ApiIdParam } from '../../openapi/decorators.ts';
import { bookingIdParam, type BookingIdParam } from './bookings.schemas.ts';
import { BookingsService } from './bookings.service.ts';
import { toCalendarFile } from './calendar.ts';

@ApiTags('Bookings')
@Controller('bookings/:id/calendar.ics')
export class CalendarController {
  constructor(
    private readonly bookings: BookingsService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  @Get()
  @RequirePermission('booking:read_own')
  @Header('Content-Type', 'text/calendar; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="session.ics"')
  @ApiOperation({
    summary: 'A booking as a calendar file',
    description:
      'For the customer and the consultant of the booking. After a move or a cancellation the file describes the same event with a higher `SEQUENCE`, so importing it again updates the calendar.',
  })
  @ApiIdParam()
  @ApiOkResponse({
    description: 'An iCalendar file',
    content: { 'text/calendar': { schema: { type: 'string' } } },
  })
  @ApiErrors(400, 404)
  async download(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(bookingIdParam)) { id }: BookingIdParam,
  ) {
    const booking = await this.bookings.requireOwn(user, id);
    const other = booking.customer.id === user.id ? booking.consultant : booking.customer;
    return toCalendarFile(
      {
        id,
        sequence: booking.calendarSequence,
        startAt: booking.startAt,
        endAt: booking.endAt,
        cancelled: booking.status === 'cancelled',
        title: `${booking.service.name} with ${other.fullName}`,
        description: ['Booked on SlotSync.', booking.agenda].filter(Boolean).join('\n\n'),
        location: booking.meetingLink,
      },
      this.now(),
    );
  }
}
