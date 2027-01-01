import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import { ROLES, type AuthUser, type Role } from '../../common/types.ts';

interface UserRow {
  id: string;
  email: string;
  full_name: string;
  status: 'active' | 'suspended';
  timezone: string | null;
  password_hash: string;
}

/** Only what should change. */
export interface ProfileChange {
  fullName?: string | undefined;
  timezone?: string | undefined;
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
  const { id, email, status, timezone } = row;
  return { id, email, fullName: row.full_name, status, timezone, roles };
}

const asRow = (r: Record<string, unknown>): UserRow => ({
  id: String(r.id),
  email: String(r.email),
  full_name: String(r.full_name),
  status: r.status === 'suspended' ? 'suspended' : 'active',
  timezone: r.timezone == null ? null : String(r.timezone),
  password_hash: String(r.password_hash),
});

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async findOne(where: 'email' | 'id', value: string) {
    const res = await this.db.execute({
      sql: `SELECT id, email, full_name, status, timezone, password_hash FROM users WHERE ${where} = ?`,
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
      sql: `SELECT u.id, u.email, u.full_name, u.status, u.timezone, u.password_hash,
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

  async updatePasswordHash(id: string, hash: string): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE users SET password_hash = ? WHERE id = ?',
      args: [hash, id],
    });
  }

  async updateProfile(id: string, { fullName, timezone }: ProfileChange): Promise<void> {
    await this.db.execute({
      sql: `UPDATE users SET full_name = COALESCE(?, full_name), timezone = COALESCE(?, timezone)
            WHERE id = ?`,
      args: [fullName ?? null, timezone ?? null, id],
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
