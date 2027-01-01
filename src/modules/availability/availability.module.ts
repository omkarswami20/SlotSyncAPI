import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { AvailabilityController } from './availability.controller.ts';
import { AvailabilityRepository } from './availability.repository.ts';
import { AvailabilityService } from './availability.service.ts';
import { ExceptionsController } from './exceptions.controller.ts';
import { ExceptionsRepository } from './exceptions.repository.ts';
import { ExceptionsService } from './exceptions.service.ts';

@Module({
  controllers: [AvailabilityController, ExceptionsController],
  providers: [
    AvailabilityService,
    AvailabilityRepository,
    ExceptionsService,
    ExceptionsRepository,
    clockProvider,
  ],
  exports: [AvailabilityService],
})
export class AvailabilityModule {}
