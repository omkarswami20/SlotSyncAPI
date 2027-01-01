import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.ts';
import { UsersModule } from '../users/users.module.ts';
import { LiveController } from './live.controller.ts';
import { LiveService } from './live.service.ts';
import { LiveStreams } from './live-streams.service.ts';

/** Tells open pages that something they show has changed. */
@Module({
  imports: [AuthModule, UsersModule],
  controllers: [LiveController],
  providers: [LiveService, LiveStreams],
})
export class LiveModule {}
