import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.ts';
import { ConsultantsModule } from '../consultants/consultants.module.ts';
import { NotificationsModule } from '../notifications/notifications.module.ts';
import { UsersModule } from '../users/users.module.ts';
import { AdminController } from './admin.controller.ts';
import { AdminRepository } from './admin.repository.ts';
import { AdminService } from './admin.service.ts';

@Module({
  imports: [AuditModule, UsersModule, ConsultantsModule, NotificationsModule],
  controllers: [AdminController],
  providers: [AdminService, AdminRepository],
})
export class AdminModule {}
