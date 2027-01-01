import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { conflict, forbidden } from '../../common/errors.ts';
import type { AuthUser } from '../../common/types.ts';
import { BookingsService } from '../bookings/bookings.service.ts';
import { DirectoryService } from '../directory/directory.service.ts';
import { ReviewsRepository } from './reviews.repository.ts';
import type { ReviewInput, ReviewsQuery } from './reviews.schemas.ts';

const alreadyReviewed = () =>
  conflict('ALREADY_REVIEWED', 'You have already reviewed this session.');

/** What customers say about a session that took place. */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly reviews: ReviewsRepository,
    private readonly bookings: BookingsService,
    private readonly directory: DirectoryService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  async create(user: AuthUser, bookingId: string, input: ReviewInput) {
    const booking = await this.bookings.requireOwn(user, bookingId);
    if (booking.customer.id !== user.id) {
      throw forbidden('Only the customer of a session can review it.');
    }
    if (booking.review) throw alreadyReviewed();
    if (!this.bookings.canReview(booking, user.id)) {
      throw conflict('NOT_COMPLETED', 'You can review a session after it has taken place.');
    }
    const comment = input.comment || null;
    const createdAt = this.now();
    if (!(await this.reviews.insert(bookingId, input.rating, comment, createdAt))) {
      throw alreadyReviewed();
    }
    return { rating: input.rating, comment, createdAt };
  }

  /** For everybody, so the author is a first name only. */
  async listFor(consultantId: string, { page, limit }: ReviewsQuery) {
    await this.directory.requireListed(consultantId);
    const found = await this.reviews.listFor(consultantId, limit, (page - 1) * limit);
    const reviews = found.reviews.map((r) => ({ ...r, author: r.author.split(/\s+/)[0]! }));
    return { reviews, page, limit, total: found.total };
  }
}
