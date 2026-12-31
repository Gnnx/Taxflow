import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AppError } from '../common/errors';
import { parseIsoDate } from '../common/dates';

export interface FiscalPeriod {
  id: string;
  tenant_id: string;
  year: number;
  month: number | null;
  status: 'OPEN' | 'LOCKED' | 'FILED';
}

@Injectable()
export class PeriodsService {
  constructor(private readonly db: DatabaseService) {}

  async ensure(tenantId: string, year: number, month: number | null): Promise<FiscalPeriod> {
    const existing = await this.db.one<FiscalPeriod>(
      `select * from fiscal_periods where tenant_id = $1 and year = $2 and coalesce(month, 0) = coalesce($3, 0)`,
      [tenantId, year, month],
    );
    if (existing) return existing;
    const created = await this.db.one<FiscalPeriod>(
      `insert into fiscal_periods (tenant_id, year, month) values ($1,$2,$3) returning *`,
      [tenantId, year, month],
    );
    return created!;
  }

  /** Writes to a locked or filed period require an explicit platform admin action. */
  async assertWritable(tenantId: string, year: number, month: number | null, isPlatformAdmin: boolean): Promise<void> {
    const period = await this.db.one<FiscalPeriod>(
      `select * from fiscal_periods where tenant_id = $1 and year = $2 and coalesce(month, 0) = coalesce($3, 0)`,
      [tenantId, year, month],
    );
    if (!period) return;
    if (period.status !== 'OPEN' && !isPlatformAdmin) {
      throw AppError.forbidden(
        'PERIOD_LOCKED',
        `The fiscal period ${month ? `${month}/${year}` : year} is ${period.status.toLowerCase()} and cannot be modified`,
      );
    }
  }

  monthRange(periodStart: string, periodEnd: string): { year: number; month: number | null } {
    const start = parseIsoDate(periodStart);
    const end = parseIsoDate(periodEnd);
    const sameMonth = start.getUTCFullYear() === end.getUTCFullYear() && start.getUTCMonth() === end.getUTCMonth();
    return { year: start.getUTCFullYear(), month: sameMonth ? start.getUTCMonth() + 1 : null };
  }
}
