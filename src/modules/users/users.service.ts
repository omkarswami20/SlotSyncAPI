import { Injectable } from '@nestjs/common';
import { UsersRepository, type ProfileChange } from './users.repository.ts';

/** What other modules may do with users. They never touch the repository directly. */
@Injectable()
export class UsersService {
  constructor(private readonly users: UsersRepository) {}

  findByEmail(email: string) {
    return this.users.findByEmail(email);
  }

  findById(id: string) {
    return this.users.findById(id);
  }

  updateProfile(id: string, change: ProfileChange) {
    return this.users.updateProfile(id, change);
  }

  updatePasswordHash(id: string, hash: string) {
    return this.users.updatePasswordHash(id, hash);
  }

  countActiveAdmins() {
    return this.users.countActiveAdmins();
  }

  async listPage(page: number, limit: number) {
    const { users, total } = await this.users.list(limit, (page - 1) * limit);
    return { users, page, limit, total };
  }
}
