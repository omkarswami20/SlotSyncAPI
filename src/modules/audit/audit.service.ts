import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../common/clock.ts';
import { DB, type Db } from '../../db/client.ts';
import type { Tx } from '../../db/transaction.ts';
import { AuditRepository } from './audit.repository.ts';
import type { AuditAction, AuditQuery } from './audit.schemas.ts';

/** The admin who acts, and the request in which they do it. */
export interface Actor {
  id: string;
  requestId: string;
}

export interface AuditEvent {
  action: AuditAction;
  targetId: string;
  userId: string | null;
}

@Injectable()
export class AuditService {
  constructor(
    private readonly audit: AuditRepository,
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** Takes the transaction of the change, so that there is never a change without its entry. */
  record(tx: Tx, actor: Actor, event: AuditEvent): Promise<void> {
    return this.write(tx, actor, event);
  }

  /** For something that happened in another system, where no transaction can include both. */
  recordAfterwards(actor: Actor, event: AuditEvent): Promise<void> {
    return this.write(this.db, actor, event);
  }

  async list(query: AuditQuery) {
    const { entries, total } = await this.audit.list(query);
    return { entries, page: query.page, limit: query.limit, total };
  }

  private write(executor: Tx | Db, actor: Actor, event: AuditEvent) {
    return this.audit.insert(executor, {
      ...event,
      actorId: actor.id,
      requestId: actor.requestId,
      createdAt: this.now(),
    });
  }
}
