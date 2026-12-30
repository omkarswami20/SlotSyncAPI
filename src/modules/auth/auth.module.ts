import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.ts';
import { AuthController } from './auth.controller.ts';
import { AuthRepository } from './auth.repository.ts';
import { AuthService } from './auth.service.ts';
import { SessionPruneJob } from './session-prune.job.ts';

@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [AuthService, AuthRepository, SessionPruneJob],
  exports: [AuthService],
})
export class AuthModule {}
