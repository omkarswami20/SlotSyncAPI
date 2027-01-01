import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import { ROLES, type AuthUser, type Role } from '../../common/types.ts';

export interface SessionRecord {
  expiresAt: number;
  user: AuthUser;
}

@Injectable()
export class AuthRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Creates the user and their initial role in one atomic batch. */
  async createUser(input: {
    id: string;
    email: string;
    passwordHash: string;
    fullName: string;
    timezone: string | null;
    role: Role;
    /** When given, the first session is created in the same atomic batch. */
    session?: { hash: string; expiresAt: number };
    /** When given, a pending consultant application is filed in the same batch. */
    application?: { id: string; headline: string; bio: string };
  }): Promise<void> {
    const now = Date.now();
    await this.db.batch(
      [
        {
          sql: `INSERT INTO users (id, email, password_hash, full_name, timezone, status, created_at)
                  VALUES (?, ?, ?, ?, ?, 'active', ?)`,
          args: [input.id, input.email, input.passwordHash, input.fullName, input.timezone, now],
        },
        {
          sql: 'INSERT INTO user_roles (user_id, role) VALUES (?, ?)',
          args: [input.id, input.role],
        },
        ...(input.application
          ? [
              {
                sql: `INSERT INTO consultant_applications (id, user_id, headline, bio, status, created_at)
                        VALUES (?, ?, ?, ?, 'pending', ?)`,
                args: [
                  input.application.id,
                  input.id,
                  input.application.headline,
                  input.application.bio,
                  now,
                ],
              },
            ]
          : []),
        ...(input.session
          ? [
              {
                sql: `INSERT INTO sessions (id_hash, user_id, expires_at, created_at)
                        VALUES (?, ?, ?, ?)`,
                args: [input.session.hash, input.id, input.session.expiresAt, now],
              },
            ]
          : []),
      ],
      'write',
    );
  }

  async createSession(hash: string, userId: string, expiresAt: number): Promise<void> {
    await this.db.execute({
      sql: 'INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
      args: [hash, userId, expiresAt, Date.now()],
    });
  }

  /** One query: the session, its user and the user's roles. */
  async findSession(hash: string): Promise<SessionRecord | null> {
    const res = await this.db.execute({
      sql: `SELECT s.expires_at, u.id, u.email, u.full_name, u.status, u.timezone,
                     COALESCE((SELECT group_concat(role) FROM user_roles WHERE user_id = u.id), '') AS roles
              FROM sessions s JOIN users u ON u.id = s.user_id
              WHERE s.id_hash = ?`,
      args: [hash],
    });
    const row = res.rows[0];
    if (!row) return null;
    return {
      expiresAt: Number(row.expires_at),
      user: {
        id: String(row.id),
        email: String(row.email),
        fullName: String(row.full_name),
        status: row.status === 'suspended' ? 'suspended' : 'active',
        timezone: row.timezone == null ? null : String(row.timezone),
        roles: String(row.roles)
          .split(',')
          .filter((r): r is Role => (ROLES as readonly string[]).includes(r)),
      },
    };
  }

  /** Those of these sessions that still give access. */
  async findActive(hashes: string[]): Promise<string[]> {
    const res = await this.db.execute({
      sql: `SELECT s.id_hash FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.id_hash IN (${hashes.map(() => '?').join(', ')})
              AND s.expires_at >= ? AND u.status = 'active'`,
      args: [...hashes, Date.now()],
    });
    return res.rows.map((r) => String(r.id_hash));
  }

  /** Returns whose session it was. */
  async deleteSession(hash: string): Promise<string | null> {
    const res = await this.db.execute({
      sql: 'DELETE FROM sessions WHERE id_hash = ? RETURNING user_id',
      args: [hash],
    });
    return res.rows[0] ? String(res.rows[0].user_id) : null;
  }

  async deleteUserSessions(userId: string, exceptHash?: string): Promise<void> {
    if (exceptHash) {
      await this.db.execute({
        sql: 'DELETE FROM sessions WHERE user_id = ? AND id_hash != ?',
        args: [userId, exceptHash],
      });
    } else {
      await this.db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [userId] });
    }
  }

  async deleteExpiredSessions(): Promise<number> {
    const res = await this.db.execute({
      sql: 'DELETE FROM sessions WHERE expires_at < ?',
      args: [Date.now()],
    });
    return res.rowsAffected;
  }
}
