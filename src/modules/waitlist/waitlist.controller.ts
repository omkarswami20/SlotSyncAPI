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
import {
  joinSchema,
  waitlistQuery,
  type JoinInput,
  type WaitlistQuery,
} from './waitlist.schemas.ts';
import { WaitlistService } from './waitlist.service.ts';

type Entry = NonNullable<Awaited<ReturnType<WaitlistService['join']>>>;
const iso = (ms: number) => new Date(ms).toISOString();

@ApiTags('Waitlist')
@Controller('waitlist')
export class WaitlistController {
  constructor(private readonly waitlist: WaitlistService) {}

  @Post()
  @RequirePermission('booking:create')
  @ApiOperation({
    summary: 'Wait for a full day',
    description:
      "`date` is in the consultant's time zone. When a time of that day becomes free, the first in line gets a message and the time is held for them for 15 minutes; take it with `POST /bookings`. `409 SLOTS_AVAILABLE` if the day is not full for you, `409 ALREADY_WAITING`, `409 TOO_MANY_WAITLISTS` above 10 days, `409 CANNOT_BOOK_SELF`, `422 DAY_NOT_BOOKABLE` if nothing can be booked that day anyway.",
  })
  @ApiZodBody(joinSchema, {
    serviceId: '00000000-0000-4000-8000-000000000000',
    date: '2027-03-15',
  })
  @ApiJson(201, 'WaitlistEntryEnvelope', 'Waiting')
  @ApiErrors(400, 404, 409)
  @ApiJson(422, 'Error', 'Not a working day, in the past, or too far ahead (DAY_NOT_BOOKABLE)')
  async join(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(joinSchema)) input: JoinInput,
  ) {
    const entry = await this.waitlist.join(user.id, input);
    return { entry: entry && this.present(entry) };
  }

  @Get()
  @RequirePermission('booking:create')
  @ApiOperation({
    summary: 'The days I wait for',
    description:
      'Offers first, then by day. Expired and closed entries stay in the list until their day is over.',
  })
  @ApiZodQuery(waitlistQuery)
  @ApiJson(200, 'WaitlistPage', 'One page')
  @ApiErrors(400)
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(waitlistQuery)) query: WaitlistQuery,
  ) {
    const { entries, ...page } = await this.waitlist.listMine(user.id, query);
    return { entries: entries.map((e) => this.present(e)), ...page };
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('booking:create')
  @ApiOperation({ summary: 'Stop waiting, or refuse an offer' })
  @ApiIdParam()
  @ApiNoContentResponse({ description: 'Left. An offered time goes to the next in line' })
  @ApiErrors(400, 404)
  async leave(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(uuidParam)) { id }: UuidParam,
  ): Promise<void> {
    await this.waitlist.leave(user.id, id);
  }

  private present(e: Entry) {
    const offer = this.waitlist.isOver(e.offer) ? null : e.offer;
    return {
      id: e.id,
      consultant: { id: e.consultantId, fullName: e.consultantName },
      service: e.service,
      date: e.date,
      timezone: e.timezone,
      status: e.status === 'offered' && !offer ? 'expired' : e.status,
      position: e.status === 'waiting' ? e.ahead + 1 : null,
      offer: offer && {
        startAt: iso(offer.startAt),
        endAt: iso(offer.endAt),
        expiresAt: iso(offer.expiresAt),
      },
      createdAt: iso(e.createdAt),
    };
  }
}
