import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { toAmount } from '../common/money';

export interface ObligationInput {
  tenantId: string;
  taxType: 'VAT' | 'CIT' | 'PIT' | 'PAYROLL' | 'PROPERTY';
  periodStart: string;
  periodEnd: string;
  amount: number;
  dueDate: string | null;
  authority: string;
  sourceType: string;
  sourceId: string;
  reference?: string;
  municipalityId?: string | null;
}

export interface ObligationRow {
  id: string;
  tenant_id: string;
  tax_type: string;
  authority: string;
  period_start: string;
  period_end: string;
  /** Money columns are numbers on the way out, whatever the driver returned. */
  amount: number;
  paid_amount: number;
  due_date: string;
  status: string;
  reference: string | null;
  municipality_id: string | null;
  matched_amount?: number;
  balance?: number;
}

@Injectable()
export class ObligationsService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Idempotent per (tenant, source). Recomputing a period updates the open
   * obligation rather than creating a duplicate, and never touches one that is
   * already settled or partially paid without leaving the paid amount intact.
   */
  async upsertForSource(input: ObligationInput): Promise<ObligationRow> {
    const existing = await this.db.one<ObligationRow>(
      `select * from obligations where tenant_id = $1 and source_type = $2 and source_id = $3`,
      [input.tenantId, input.sourceType, input.sourceId],
    );

    if (existing) {
      if (existing.status === 'SETTLED') return existing;
      const updated = await this.db.one<ObligationRow>(
        `update obligations set amount = $2, due_date = coalesce($3, due_date), authority = $4
          where id = $1 returning *`,
        [existing.id, input.amount, input.dueDate, input.authority],
      );
      return updated!;
    }

    const created = await this.db.one<ObligationRow>(
      `insert into obligations
        (tenant_id, tax_type, authority, municipality_id, period_start, period_end, amount, due_date, source_type, source_id, reference)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
      [
        input.tenantId,
        input.taxType,
        input.authority,
        input.municipalityId ?? null,
        input.periodStart,
        input.periodEnd,
        input.amount,
        input.dueDate ?? input.periodEnd,
        input.sourceType,
        input.sourceId,
        input.reference ?? null,
      ],
    );
    return created!;
  }

  async listForTenant(
    tenantId: string,
    options: { status?: string; limit?: number; from?: string; to?: string } = {},
  ): Promise<ObligationRow[]> {
    await this.refreshStatuses(tenantId);
    const filters: string[] = ['o.tenant_id = $1'];
    const values: unknown[] = [tenantId];
    if (options.status) {
      values.push(options.status);
      filters.push(`o.status = $${values.length}`);
    }
    if (options.from) {
      values.push(options.from);
      filters.push(`o.due_date >= $${values.length}`);
    }
    if (options.to) {
      values.push(options.to);
      filters.push(`o.due_date <= $${values.length}`);
    }
    values.push(options.limit ?? 100);
    const rows = await this.db.query<ObligationRow>(
      `select o.*, b.matched_amount, b.balance
         from obligations o
         left join obligation_balances b on b.id = o.id
        where ${filters.join(' and ')}
        order by o.due_date asc
        limit $${values.length}`,
      values,
    );
    // numeric columns arrive as strings from some drivers; one shape everywhere.
    return rows.map((row) => ({
      ...row,
      amount: toAmount(row.amount),
      paid_amount: toAmount(row.paid_amount),
      matched_amount: row.matched_amount === undefined ? undefined : toAmount(row.matched_amount),
      balance: row.balance === undefined ? undefined : toAmount(row.balance),
    }));
  }

  /** Status is derived from dates and matched payments, never edited by hand. */
  async refreshStatuses(tenantId: string): Promise<void> {
    await this.db.query(
      `update obligations o
          set status = case
                when o.status = 'CANCELLED' then 'CANCELLED'
                when coalesce(b.matched_amount, 0) >= o.amount - 0.005 then 'SETTLED'
                when coalesce(b.matched_amount, 0) > 0 then 'PARTIAL'
                when o.due_date < current_date then 'OVERDUE'
                else 'OPEN'
              end,
              paid_amount = coalesce(b.matched_amount, 0)
         from obligation_balances b
        where b.id = o.id and o.tenant_id = $1 and o.status <> 'CANCELLED'`,
      [tenantId],
    );
  }

  async totals(tenantId: string): Promise<{ outstanding: number; overdue: number; settled: number; count: number }> {
    await this.refreshStatuses(tenantId);
    const row = await this.db.one<{ outstanding: string; overdue: string; settled: string; count: string }>(
      `select
         coalesce(sum(case when status in ('OPEN','PARTIAL','OVERDUE') then amount - paid_amount else 0 end), 0) as outstanding,
         coalesce(sum(case when status = 'OVERDUE' then amount - paid_amount else 0 end), 0) as overdue,
         coalesce(sum(case when status = 'SETTLED' then paid_amount else 0 end), 0) as settled,
         count(*) as count
       from obligations where tenant_id = $1`,
      [tenantId],
    );
    return {
      outstanding: toAmount(row?.outstanding),
      overdue: toAmount(row?.overdue),
      settled: toAmount(row?.settled),
      count: Number(row?.count ?? 0),
    };
  }

  async byId(tenantId: string, id: string): Promise<ObligationRow> {
    const row = await this.db.one<ObligationRow>(
      `select o.*, b.matched_amount, b.balance from obligations o
        left join obligation_balances b on b.id = o.id
        where o.id = $1 and o.tenant_id = $2`,
      [id, tenantId],
    );
    if (!row) throw new Error('Obligation not found');
    return row;
  }
}
