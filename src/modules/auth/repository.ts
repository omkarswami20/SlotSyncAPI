import type { Db } from '../../db/client.ts';
import type { Role } from '../../lib/types.ts';

export function createAuthRepository(db: Db) {
  return {
    /** Creates the user and their initial role in one atomic batch. */
    async createUser(input: {
      id: string;
      email: string;
      passwordHash: string;
      fullName: string;
      role: Role;
    }): Promise<void> {
      const now = Date.now();
      await db.batch(
        [
          {
            sql: `INSERT INTO users (id, email, password_hash, full_name, status, created_at)
                  VALUES (?, ?, ?, ?, 'active', ?)`,
            args: [input.id, input.email, input.passwordHash, input.fullName, now],
          },
          {
            sql: 'INSERT INTO user_roles (user_id, role) VALUES (?, ?)',
            args: [input.id, input.role],
          },
        ],
        'write',
      );
    },

    async createSession(hash: string, userId: string, expiresAt: number): Promise<void> {
      await db.execute({
        sql: 'INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
        args: [hash, userId, expiresAt, Date.now()],
      });
    },

    async findSession(hash: string): Promise<{ userId: string; expiresAt: number } | null> {
      const res = await db.execute({
        sql: 'SELECT user_id, expires_at FROM sessions WHERE id_hash = ?',
        args: [hash],
      });
      const row = res.rows[0];
      if (!row) return null;
      return { userId: String(row.user_id), expiresAt: Number(row.expires_at) };
    },

    async deleteSession(hash: string): Promise<void> {
      await db.execute({ sql: 'DELETE FROM sessions WHERE id_hash = ?', args: [hash] });
    },

    async deleteUserSessions(userId: string, exceptHash?: string): Promise<void> {
      if (exceptHash) {
        await db.execute({
          sql: 'DELETE FROM sessions WHERE user_id = ? AND id_hash != ?',
          args: [userId, exceptHash],
        });
      } else {
        await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [userId] });
      }
    },

    async deleteExpiredSessions(): Promise<void> {
      await db.execute({ sql: 'DELETE FROM sessions WHERE expires_at < ?', args: [Date.now()] });
    },
  };
}
export type AuthRepository = ReturnType<typeof createAuthRepository>;
