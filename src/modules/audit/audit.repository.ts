import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from '../../db/client.ts';
import type { Tx } from '../../db/transaction.ts';
import type { AuditAction, AuditQuery } from './audit.schemas.ts';

export interface AuditRow {
  createdAt: number;
  actorId: string;
  action: AuditAction;
  targetId: string;
  userId: string | null;
  requestId: string;
}

@Injectable()
export class AuditRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async insert(executor: Tx | Db, row: AuditRow): Promise<void> {
    await executor.execute({
      sql: `INSERT INTO audit_log (created_at, actor_id, action, target_id, user_id, request_id)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [row.createdAt, row.actorId, row.action, row.targetId, row.userId, row.requestId],
    });
  }

  async list({ action, from, to, page, limit }: AuditQuery) {
    const conditions: string[] = [];
    const args: (string | number)[] = [];
    const add = (condition: string, value: string | number | undefined) => {
      if (value === undefined) return;
      conditions.push(condition);
      args.push(value);
    };
    add('l.action = ?', action);
    add('l.created_at >= ?', from && Date.parse(from));
    add('l.created_at < ?', to && Date.parse(to));
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows, count] = await Promise.all([
      this.db.execute({
        sql: `SELECT l.*, a.full_name AS actor_name, u.full_name AS user_name, u.email AS user_email
              FROM audit_log l
              JOIN users a ON a.id = l.actor_id
              LEFT JOIN users u ON u.id = l.user_id
              ${where} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
        args: [...args, limit, (page - 1) * limit],
      }),
      this.db.execute({ sql: `SELECT COUNT(*) AS n FROM audit_log l ${where}`, args }),
    ]);
    const entries = rows.rows.map((r) => ({
      id: Number(r.id),
      action: String(r.action) as AuditAction,
      createdAt: new Date(Number(r.created_at)).toISOString(),
      actor: { id: String(r.actor_id), fullName: String(r.actor_name) },
      user:
        r.user_id == null
          ? null
          : {
              id: String(r.user_id),
              fullName: String(r.user_name),
              email: String(r.user_email),
            },
      targetId: String(r.target_id),
      requestId: String(r.request_id),
    }));
    return { entries, total: Number(count.rows[0]?.n ?? 0) };
  }
}
