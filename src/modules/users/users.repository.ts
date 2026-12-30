import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import { ROLES, type AuthUser, type Role } from '../../common/types.ts';

interface UserRow {
  id: string;
  email: string;
  full_name: string;
  status: 'active' | 'suspended';
  password_hash: string;
}

const isRole = (value: string): value is Role => (ROLES as readonly string[]).includes(value);

async function loadRoles(db: Db, userId: string): Promise<Role[]> {
  const result = await db.execute({
    sql: 'SELECT role FROM user_roles WHERE user_id = ? ORDER BY role',
    args: [userId],
  });
  return result.rows.map((r) => String(r.role)).filter(isRole);
}

function toUser(row: UserRow, roles: Role[]): AuthUser {
  return { id: row.id, email: row.email, fullName: row.full_name, status: row.status, roles };
}

const asRow = (r: Record<string, unknown>): UserRow => ({
  id: String(r.id),
  email: String(r.email),
  full_name: String(r.full_name),
  status: r.status === 'suspended' ? 'suspended' : 'active',
  password_hash: String(r.password_hash),
});

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async findOne(where: 'email' | 'id', value: string) {
    const res = await this.db.execute({
      sql: `SELECT id, email, full_name, status, password_hash FROM users WHERE ${where} = ?`,
      args: [value],
    });
    const row = res.rows[0];
    if (!row) return null;
    const u = asRow(row);
    return { user: toUser(u, await loadRoles(this.db, u.id)), passwordHash: u.password_hash };
  }

  findByEmail(email: string) {
    return this.findOne('email', email);
  }

  findById(id: string) {
    return this.findOne('id', id);
  }

  async list(limit: number, offset: number): Promise<{ users: AuthUser[]; total: number }> {
    const total = Number(
      (await this.db.execute('SELECT COUNT(*) AS n FROM users')).rows[0]?.n ?? 0,
    );
    const res = await this.db.execute({
      sql: `SELECT u.id, u.email, u.full_name, u.status, u.password_hash,
                     COALESCE(group_concat(r.role), '') AS roles
              FROM users u LEFT JOIN user_roles r ON r.user_id = u.id
              GROUP BY u.id ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
      args: [limit, offset],
    });
    const users = res.rows.map((r) =>
      toUser(
        asRow(r),
        String(r.roles)
          .split(',')
          .filter((x) => x && isRole(x)) as Role[],
      ),
    );
    return { users, total };
  }

  async setStatus(id: string, status: 'active' | 'suspended'): Promise<boolean> {
    const res = await this.db.execute({
      sql: 'UPDATE users SET status = ? WHERE id = ?',
      args: [status, id],
    });
    return res.rowsAffected > 0;
  }

  async updatePasswordHash(id: string, hash: string): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE users SET password_hash = ? WHERE id = ?',
      args: [hash, id],
    });
  }

  async updateName(id: string, fullName: string): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE users SET full_name = ? WHERE id = ?',
      args: [fullName, id],
    });
  }

  async countActiveAdmins(): Promise<number> {
    const res = await this.db.execute(
      `SELECT COUNT(*) AS n FROM user_roles r JOIN users u ON u.id = r.user_id
         WHERE r.role = 'admin' AND u.status = 'active'`,
    );
    return Number(res.rows[0]?.n ?? 0);
  }
}
