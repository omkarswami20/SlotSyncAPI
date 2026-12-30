import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.ts';
import { ConsultantsModule } from '../consultants/consultants.module.ts';
import { UsersModule } from '../users/users.module.ts';
import { AdminController } from './admin.controller.ts';
import { AdminService } from './admin.service.ts';

@Module({
  imports: [UsersModule, AuthModule, ConsultantsModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
