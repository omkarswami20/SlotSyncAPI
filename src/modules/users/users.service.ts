import { Injectable } from '@nestjs/common';
import { UsersRepository } from './users.repository.ts';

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

  updateName(id: string, fullName: string) {
    return this.users.updateName(id, fullName);
  }

  updatePasswordHash(id: string, hash: string) {
    return this.users.updatePasswordHash(id, hash);
  }

  setStatus(id: string, status: 'active' | 'suspended') {
    return this.users.setStatus(id, status);
  }

  countActiveAdmins() {
    return this.users.countActiveAdmins();
  }

  async listPage(page: number, limit: number) {
    const { users, total } = await this.users.list(limit, (page - 1) * limit);
    return { users, page, limit, total };
  }
}
