import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { Public } from '../../common/decorators/public.decorator.ts';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.ts';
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
  reviewSchema,
  reviewsQuery,
  type ReviewInput,
  type ReviewsQuery,
} from './reviews.schemas.ts';
import { ReviewsService } from './reviews.service.ts';

const present = <T extends { createdAt: number }>(review: T) => ({
  ...review,
  createdAt: new Date(review.createdAt).toISOString(),
});

@ApiTags('Reviews')
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post('bookings/:id/review')
  @RequirePermission('review:create')
  @ApiOperation({
    summary: 'Review a session I attended',
    description:
      'By the customer of the booking, once, after the session ended. It cannot be changed later. `409 NOT_COMPLETED` before the end or for a cancelled booking, `409 ALREADY_REVIEWED` the second time.',
  })
  @ApiIdParam()
  @ApiZodBody(reviewSchema, { rating: 5, comment: 'Clear advice and a good plan.' })
  @ApiJson(201, 'ReviewEnvelope', 'Saved')
  @ApiErrors(400, 404, 409)
  async create(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(uuidParam)) { id }: UuidParam,
    @Body(new ZodValidationPipe(reviewSchema)) input: ReviewInput,
  ) {
    return { review: present(await this.reviews.create(user, id, input)) };
  }

  @Get('consultants/:id/reviews')
  @Public()
  @RateLimit('publicPages')
  @ApiOperation({
    summary: 'Reviews of a consultant, newest first',
    description: 'No login needed. Shows the first name of the author only.',
  })
  @ApiIdParam()
  @ApiZodQuery(reviewsQuery)
  @ApiJson(200, 'ReviewsPage', 'One page of reviews')
  @ApiErrors(400, 404, 429)
  async list(
    @Param(new ZodValidationPipe(uuidParam)) { id }: UuidParam,
    @Query(new ZodValidationPipe(reviewsQuery)) query: ReviewsQuery,
  ) {
    const { reviews, ...page } = await this.reviews.listFor(id, query);
    return { reviews: reviews.map(present), ...page };
  }
}
