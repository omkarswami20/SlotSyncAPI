import { Module } from '@nestjs/common';
import { UsersRepository } from './users.repository.ts';
import { UsersService } from './users.service.ts';

/** Accounts and roles for the other modules. No routes of its own. */
@Module({
  providers: [UsersService, UsersRepository],
  exports: [UsersService],
})
export class UsersModule {}
