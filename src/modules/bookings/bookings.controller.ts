import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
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
import { BookingsService, type Booking, type Slot } from './bookings.service.ts';

const iso = (ms: number) => new Date(ms).toISOString();

/** The platform's cut and the consultant's earnings are shown to the consultant only. */
const present = (b: Booking | null, viewerId: string) =>
  b && {
    ...(b.consultant.id === viewerId
      ? {
          commissionInr: b.commissionPaise / 100,
          earningsInr: (b.pricePaise - b.commissionPaise) / 100,
        }
      : {}),
    priceInr: b.pricePaise / 100,
    id: b.id,
    consultant: b.consultant,
    customer: b.customer,
    service: b.service,
    startAt: iso(b.startAt),
    endAt: iso(b.endAt),
    status: b.status,
    cancelledAt: b.cancelledAt === null ? null : iso(b.cancelledAt),
    cancelledBy: b.cancelledBy,
    cancelReason: b.cancelReason,
  };

const presentSlots = ({ timezone, slots }: { timezone: string | null; slots: Slot[] }) => ({
  timezone,
  slots: slots.map((s) => ({ startAt: iso(s.startAt), endAt: iso(s.endAt) })),
});

@ApiTags('Bookings')
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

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
      "`startAt` must be a slot from `/bookings/slots`. `409 SLOT_TAKEN` if someone else got it first, `409 CUSTOMER_BUSY` if you already have a session that overlaps it (on either side), `409 CANNOT_BOOK_SELF` for your own service, `422 INVALID_SLOT` if it was never a slot, `422 TOO_SOON` within the consultant's minimum notice, `422 TOO_FAR_AHEAD` beyond 90 days.",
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
  ) {
    return { booking: present(await this.bookings.book(user, input, requestId), user.id) };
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
    return { bookings: bookings.map((b) => present(b, user.id)), ...page };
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
      booking: present(await this.bookings.reschedule(user, id, input, requestId), user.id),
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
    return { booking: present(await this.bookings.cancel(user, id, requestId), user.id) };
  }
}
