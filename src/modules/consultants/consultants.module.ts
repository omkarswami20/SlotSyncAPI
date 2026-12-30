import { Module } from '@nestjs/common';
import { ConsultantsController } from './consultants.controller.ts';
import { ConsultantsRepository } from './consultants.repository.ts';
import { ConsultantsService } from './consultants.service.ts';

@Module({
  controllers: [ConsultantsController],
  providers: [ConsultantsService, ConsultantsRepository],
  exports: [ConsultantsService],
})
export class ConsultantsModule {}
