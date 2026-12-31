import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AppError } from '../common/errors';
import { Principal } from '../rbac/request-context';

@Injectable()
export class NotificationsService {
  constructor(private readonly db: DatabaseService) {}

  async list(principal: Principal) {
    return this.db.query(
      `select id, kind, title, body, link, read_at, created_at
         from notifications
        where tenant_id = $1 and (user_id is null or user_id = $2)
        order by created_at desc limit 50`,
      [principal.tenantId, principal.userId],
    );
  }

  async markRead(principal: Principal, id: string) {
    const updated = await this.db.one<{ id: string }>(
      `update notifications set read_at = now()
        where id = $1 and tenant_id = $2 and (user_id is null or user_id = $3) returning id`,
      [id, principal.tenantId, principal.userId],
    );
    if (!updated) throw AppError.notFound('NOTIFICATION_NOT_FOUND', 'Notification not found');
    return { id, read: true };
  }

  async markAllRead(principal: Principal) {
    await this.db.query(
      `update notifications set read_at = now()
        where tenant_id = $1 and read_at is null and (user_id is null or user_id = $2)`,
      [principal.tenantId, principal.userId],
    );
    return { ok: true };
  }

  async create(tenantId: string, input: { kind: string; title: string; body: string; link?: string; userId?: string }) {
    await this.db.query(
      `insert into notifications (tenant_id, user_id, kind, title, body, link) values ($1,$2,$3,$4,$5,$6)`,
      [tenantId, input.userId ?? null, input.kind, input.title, input.body, input.link ?? null],
    );
  }

  /** Deadline sweep: turns obligations into reminders. Runs from the scheduler. */
  async sweepDeadlines(tenantId: string): Promise<number> {
    const rows = await this.db.query<{ id: string; tax_type: string; amount: string; due_date: string; days: string }>(
      `select id, tax_type, amount, due_date, (due_date - current_date) as days from obligations
        where tenant_id = $1 and status in ('OPEN','PARTIAL')
          and (due_date - current_date) between 0 and 14`,
      [tenantId],
    );
    let created = 0;
    for (const row of rows) {
      const existing = await this.db.one<{ id: string }>(
        `select id from notifications where tenant_id = $1 and kind = 'DEADLINE'
           and body like $2 and created_at::date = current_date limit 1`,
        [tenantId, `%${row.due_date}%`],
      );
      if (existing) continue;
      await this.create(tenantId, {
        kind: 'DEADLINE',
        title: `${row.tax_type} due in ${row.days} day(s)`,
        body: `An obligation of €${Number(row.amount).toFixed(2)} is due on ${row.due_date}.`,
        link: '/app/payments',
      });
      created += 1;
    }
    return created;
  }
}
