import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import { withTransaction } from '../../db/transaction.ts';
import { AuditService, type Actor } from '../audit/audit.service.ts';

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
  rejectionReason: string | null;
}

const SELECT = `SELECT a.id, a.user_id, a.headline, a.bio, a.status, a.created_at, a.reviewed_at,
                       a.rejection_reason,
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
    rejectionReason: r.rejection_reason == null ? null : String(r.rejection_reason),
  };
}

@Injectable()
export class ConsultantsRepository {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async create(input: { id: string; userId: string; headline: string; bio: string }) {
    await this.db.execute({
      sql: `INSERT INTO consultant_applications (id, user_id, headline, bio, status, created_at)
              VALUES (?, ?, ?, ?, 'pending', ?)`,
      args: [input.id, input.userId, input.headline, input.bio, Date.now()],
    });
  }

  async listForUser(userId: string): Promise<Application[]> {
    const res = await this.db.execute({
      sql: `${SELECT} WHERE a.user_id = ? ORDER BY a.created_at DESC`,
      args: [userId],
    });
    return res.rows.map(toApplication);
  }

  async list(status?: ApplicationStatus): Promise<Application[]> {
    const res = status
      ? await this.db.execute({
          sql: `${SELECT} WHERE a.status = ? ORDER BY a.created_at DESC`,
          args: [status],
        })
      : await this.db.execute(`${SELECT} ORDER BY a.created_at DESC`);
    return res.rows.map(toApplication);
  }

  /** True if a pending application was approved. Approving, role and audit entry are atomic. */
  async approve(id: string, userId: string, reviewer: Actor): Promise<boolean> {
    return withTransaction(this.db, async (tx) => {
      const res = await tx.execute({
        sql: `UPDATE consultant_applications
                SET status = 'approved', reviewed_by = ?, reviewed_at = ?
                WHERE id = ? AND status = 'pending'`,
        args: [reviewer.id, Date.now(), id],
      });
      if (res.rowsAffected === 0) return false;
      await tx.execute({
        sql: "INSERT OR IGNORE INTO user_roles (user_id, role) VALUES (?, 'consultant')",
        args: [userId],
      });
      await tx.execute({
        sql: "DELETE FROM user_roles WHERE user_id = ? AND role = 'applicant'",
        args: [userId],
      });
      await this.audit.record(tx, reviewer, {
        action: 'application.approved',
        targetId: id,
        userId,
      });
      return true;
    });
  }

  /** True if a pending application was rejected. */
  async reject(
    id: string,
    userId: string,
    reviewer: Actor,
    reason: string | null,
  ): Promise<boolean> {
    return withTransaction(this.db, async (tx) => {
      const res = await tx.execute({
        sql: `UPDATE consultant_applications
                SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, rejection_reason = ?
                WHERE id = ? AND status = 'pending'`,
        args: [reviewer.id, Date.now(), reason, id],
      });
      if (res.rowsAffected === 0) return false;
      await this.audit.record(tx, reviewer, {
        action: 'application.rejected',
        targetId: id,
        userId,
      });
      return true;
    });
  }

  async findById(id: string): Promise<Application | null> {
    const res = await this.db.execute({ sql: `${SELECT} WHERE a.id = ?`, args: [id] });
    const row = res.rows[0];
    return row ? toApplication(row) : null;
  }
}
