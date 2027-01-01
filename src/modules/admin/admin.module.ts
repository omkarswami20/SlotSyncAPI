import { Module } from '@nestjs/common';
import { ConsultantsModule } from '../consultants/consultants.module.ts';
import { NotificationsModule } from '../notifications/notifications.module.ts';
import { UsersModule } from '../users/users.module.ts';
import { AdminController } from './admin.controller.ts';
import { AdminRepository } from './admin.repository.ts';
import { AdminService } from './admin.service.ts';

@Module({
  imports: [UsersModule, ConsultantsModule, NotificationsModule],
  controllers: [AdminController],
  providers: [AdminService, AdminRepository],
})
export class AdminModule {}
