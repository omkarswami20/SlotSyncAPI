import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { AvailabilityModule } from '../availability/availability.module.ts';
import { EarningsController } from './earnings.controller.ts';
import { EarningsRepository } from './earnings.repository.ts';
import { EarningsService } from './earnings.service.ts';

@Module({
  imports: [AvailabilityModule],
  controllers: [EarningsController],
  providers: [EarningsService, EarningsRepository, clockProvider],
})
export class EarningsModule {}
