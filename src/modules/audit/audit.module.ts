import { Module } from '@nestjs/common';
import { clockProvider } from '../../common/clock.ts';
import { AuditController } from './audit.controller.ts';
import { AuditRepository } from './audit.repository.ts';
import { AuditService } from './audit.service.ts';

@Module({
  controllers: [AuditController],
  providers: [AuditService, AuditRepository, clockProvider],
  exports: [AuditService],
})
export class AuditModule {}
