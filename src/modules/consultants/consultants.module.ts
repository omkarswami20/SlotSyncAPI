import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.ts';
import { ConsultantsController } from './consultants.controller.ts';
import { ConsultantsRepository } from './consultants.repository.ts';
import { ConsultantsService } from './consultants.service.ts';

@Module({
  imports: [AuditModule],
  controllers: [ConsultantsController],
  providers: [ConsultantsService, ConsultantsRepository],
  exports: [ConsultantsService],
})
export class ConsultantsModule {}
