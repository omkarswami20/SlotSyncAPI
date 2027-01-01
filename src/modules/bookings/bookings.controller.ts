import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { IdempotencyKey } from '../../common/decorators/idempotency-key.decorator.ts';
import { RequestId } from '../../common/decorators/request-id.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import {
  ApiErrors,
  ApiIdParam,
  ApiJson,
  ApiZodBody,
  ApiZodQuery,
} from '../../openapi/decorators.ts';
import {
  bookingIdParam,
  createBookingSchema,
  idempotencyKey,
  listBookingsQuery,
  rescheduleSchema,
  rescheduleSlotsQuery,
  slotsQuery,
  type BookingIdParam,
  type CreateBookingInput,
  type ListBookingsQuery,
  type RescheduleInput,
  type RescheduleSlotsQuery,
  type SlotsQuery,
} from './bookings.schemas.ts';
import { BookOnceService } from './book-once.service.ts';
import { presentBooking, presentSlots } from './bookings.presenter.ts';
import { BookingsService, type Booking } from './bookings.service.ts';

@ApiTags('Bookings')
@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly bookOnce: BookOnceService,
  ) {}

  @Get('slots')
  @RequirePermission('catalog:read')
  @ApiOperation({
    summary: 'List free slots',
    description:
      "Slots the consultant offers for that service between two calendar dates (inclusive, in the consultant's time zone, at most 31 days). Left out: past times, times within the consultant's minimum notice, times more than 90 days ahead, times when the consultant or you already have a session, and times inside the consultant's buffer around a session.",
  })
  @ApiZodQuery(slotsQuery)
  @ApiJson(200, 'SlotList', 'Free slots in UTC')
  @ApiErrors(400, 404)
  async listSlots(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(slotsQuery)) query: SlotsQuery,
  ) {
    return presentSlots(await this.bookings.listSlots(user, query));
  }

  @Get('platform-earnings')
  @RequirePermission('earnings:read')
  @ApiOperation({ summary: 'Platform commission over confirmed bookings (admin)' })
  @ApiOkResponse({ description: 'bookings, grossInr, commissionInr' })
  platformEarnings() {
    return this.bookings.platformEarnings();
  }

  @Post()
  @RequirePermission('booking:create')
  @ApiOperation({
    summary: 'Book a slot',
    description:
      "`startAt` must be a slot from `/bookings/slots`. `409 SLOT_TAKEN` if someone else got it first, `409 CUSTOMER_BUSY` if you already have a session that overlaps it (on either side), `409 CANNOT_BOOK_SELF` for your own service, `409 PRICE_CHANGED` if `priceInr` is not the fee any more, `422 INVALID_SLOT` if it was never a slot, `422 TOO_SOON` within the consultant's minimum notice, `422 TOO_FAR_AHEAD` beyond 90 days.",
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Send the same key when you repeat a request. You then get the booking of the first one, as it is now, with the header `Idempotency-Replayed: true`. The same key with another body is `409 IDEMPOTENCY_CONFLICT`. A refused booking is not remembered. Keys last 24 hours.',
  })
  @ApiZodBody(createBookingSchema, {
    serviceId: '00000000-0000-4000-8000-000000000000',
    startAt: '2026-12-21T03:30:00.000Z',
  })
  @ApiJson(201, 'BookingEnvelope', 'Booked')
  @ApiErrors(400, 404, 409)
  @ApiJson(
    422,
    'Error',
    'Not an available slot (INVALID_SLOT), too soon (TOO_SOON) or too far ahead (TOO_FAR_AHEAD)',
  )
  async book(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createBookingSchema)) input: CreateBookingInput,
    @RequestId() requestId: string,
    @IdempotencyKey(new ZodValidationPipe(idempotencyKey)) key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { booking, replayed } = await this.bookOnce.book(user, input, requestId, key);
    if (replayed) res.setHeader('Idempotency-Replayed', 'true');
    return { booking: this.present(booking, user) };
  }

  @Get()
  @RequirePermission('booking:read_own')
  @ApiOperation({ summary: 'My bookings (as customer or as consultant)' })
  @ApiZodQuery(listBookingsQuery)
  @ApiJson(200, 'BookingList', 'One page of bookings')
  @ApiErrors(400)
  async listMine(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listBookingsQuery)) query: ListBookingsQuery,
  ) {
    const { bookings, ...page } = await this.bookings.listMine(user.id, query);
    return { bookings: bookings.map((b) => this.present(b, user)), ...page };
  }

  @Get(':id/slots')
  @RequirePermission('booking:reschedule')
  @ApiOperation({
    summary: 'List times a booking can move to',
    description:
      "For either side of the booking. Same rules as `/bookings/slots`: dates are in the consultant's time zone, at most 31 days, and both people are free.",
  })
  @ApiIdParam()
  @ApiZodQuery(rescheduleSlotsQuery)
  @ApiJson(200, 'SlotList', 'Free slots in UTC, without the current time of the booking')
  @ApiErrors(400, 404)
  async listRescheduleSlots(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(bookingIdParam)) { id }: BookingIdParam,
    @Query(new ZodValidationPipe(rescheduleSlotsQuery)) query: RescheduleSlotsQuery,
  ) {
    return presentSlots(await this.bookings.listRescheduleSlots(user, id, query));
  }

  @Post(':id/reschedule')
  @HttpCode(200)
  @RequirePermission('booking:reschedule')
  @ApiOperation({
    summary: 'Move a booking to another slot',
    description:
      'Either side, before the session starts. `startAt` must be a slot from `/bookings/{id}/slots`. The price stays the same. If the new time is refused (`409 SLOT_TAKEN`, `409 CUSTOMER_BUSY`, `422 INVALID_SLOT`, `422 TOO_SOON`, `422 TOO_FAR_AHEAD`) the booking stays where it was.',
  })
  @ApiIdParam()
  @ApiZodBody(rescheduleSchema, { startAt: '2026-12-21T03:30:00.000Z' })
  @ApiJson(200, 'BookingEnvelope', 'Moved')
  @ApiErrors(400, 404, 409)
  @ApiJson(422, 'Error', 'Not an available slot, too soon, or more than 90 days ahead')
  async reschedule(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(bookingIdParam)) { id }: BookingIdParam,
    @Body(new ZodValidationPipe(rescheduleSchema)) input: RescheduleInput,
    @RequestId() requestId: string,
  ) {
    return {
      booking: this.present(await this.bookings.reschedule(user, id, input, requestId), user),
    };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('booking:cancel')
  @ApiOperation({
    summary: 'Cancel a booking',
    description:
      "Either side may cancel before the start time. The slot becomes free again. Other people's bookings return 404.",
  })
  @ApiIdParam()
  @ApiJson(200, 'BookingEnvelope', 'Cancelled')
  @ApiErrors(400, 404, 409)
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(bookingIdParam)) { id }: BookingIdParam,
    @RequestId() requestId: string,
  ) {
    return { booking: this.present(await this.bookings.cancel(user, id, requestId), user) };
  }

  private present(booking: Booking | null, { id }: AuthUser) {
    return (
      booking && {
        ...presentBooking(booking, id),
        canReview: this.bookings.canReview(booking, id),
        canEditDetails: this.bookings.canEditDetails(booking),
      }
    );
  }
}
