import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { BookingsModule } from '../bookings/bookings.module.ts';
import { DirectoryModule } from '../directory/directory.module.ts';
import { ReviewsController } from './reviews.controller.ts';
import { ReviewsRepository } from './reviews.repository.ts';
import { ReviewsService } from './reviews.service.ts';

@Module({
  imports: [BookingsModule, DirectoryModule],
  controllers: [ReviewsController],
  providers: [ReviewsService, ReviewsRepository, clockProvider],
})
export class ReviewsModule {}
