import type { Db } from '../../db/client.ts';

export type ApplicationStatus = 'pending' | 'approved' | 'rejected';

export interface Application {
  id: string;
  userId: string;
  applicantName: string;
  applicantEmail: string;
  headline: string;
  bio: string;
  status: ApplicationStatus;
  createdAt: number;
  reviewedAt: number | null;
}

const SELECT = `SELECT a.id, a.user_id, a.headline, a.bio, a.status, a.created_at, a.reviewed_at,
                       u.full_name, u.email
                FROM consultant_applications a JOIN users u ON u.id = a.user_id`;

function toApplication(r: Record<string, unknown>): Application {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    applicantName: String(r.full_name),
    applicantEmail: String(r.email),
    headline: String(r.headline),
    bio: String(r.bio),
    status: String(r.status) as ApplicationStatus,
    createdAt: Number(r.created_at),
    reviewedAt: r.reviewed_at == null ? null : Number(r.reviewed_at),
  };
}

export function createApplicationRepository(db: Db) {
  return {
    async create(input: { id: string; userId: string; headline: string; bio: string }) {
      await db.execute({
        sql: `INSERT INTO consultant_applications (id, user_id, headline, bio, status, created_at)
              VALUES (?, ?, ?, ?, 'pending', ?)`,
        args: [input.id, input.userId, input.headline, input.bio, Date.now()],
      });
    },

    async listForUser(userId: string): Promise<Application[]> {
      const res = await db.execute({
        sql: `${SELECT} WHERE a.user_id = ? ORDER BY a.created_at DESC`,
        args: [userId],
      });
      return res.rows.map(toApplication);
    },

    async list(status?: ApplicationStatus): Promise<Application[]> {
      const res = status
        ? await db.execute({
            sql: `${SELECT} WHERE a.status = ? ORDER BY a.created_at DESC`,
            args: [status],
          })
        : await db.execute(`${SELECT} ORDER BY a.created_at DESC`);
      return res.rows.map(toApplication);
    },

    async findById(id: string): Promise<Application | null> {
      const res = await db.execute({ sql: `${SELECT} WHERE a.id = ?`, args: [id] });
      const row = res.rows[0];
      return row ? toApplication(row) : null;
    },
  };
}
export type ApplicationRepository = ReturnType<typeof createApplicationRepository>;
