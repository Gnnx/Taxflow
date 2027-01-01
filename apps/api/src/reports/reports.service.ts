import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { TaxService } from '../tax/tax.service';
import { ObligationsService } from '../payments/obligations.service';
import { RiskService } from '../risk/risk.service';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/errors';
import { round2, toAmount } from '../common/money';
import { Principal } from '../rbac/request-context';

@Injectable()
export class ReportsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly tax: TaxService,
    private readonly obligations: ObligationsService,
    private readonly risk: RiskService,
    private readonly audit: AuditService,
  ) {}

  /** Single bundle that powers the main dashboard without N round trips. */
  async dashboard(principal: Principal, year?: number, month?: number) {
    const now = new Date();
    const y = year ?? now.getUTCFullYear();
    const m = month ?? now.getUTCMonth() + 1;

    const [position, deadlines, risk, documents, payroll, propertySummary, revenueSeries, expenseSeries] = await Promise.all([
      this.tax.position(principal.tenantId, y, m),
      this.tax.upcomingDeadlines(principal.tenantId, 6),
      this.risk.summary(principal),
      this.db.one<Record<string, string>>(
        `select count(*) filter (where status = 'NEEDS_REVIEW') as needs_review,
                count(*) filter (where status = 'APPROVED') as approved,
                count(*) as total
           from documents where tenant_id = $1`,
        [principal.tenantId],
      ),
      this.db.one<Record<string, unknown>>(
        `select id, year, month, status, totals from payroll_runs where tenant_id = $1 order by year desc, month desc limit 1`,
        [principal.tenantId],
      ),
      this.db.one<Record<string, string>>(
        `select coalesce(sum(case when status in ('OPEN','PARTIAL','OVERDUE') then assessed_amount - paid_amount else 0 end),0) as outstanding,
                coalesce(sum(assessed_amount),0) as assessed
           from property_tax_bills where tenant_id = $1 and year = $2`,
        [principal.tenantId, y],
      ),
      this.monthlySeries(principal.tenantId, y, 'INCOME'),
      this.monthlySeries(principal.tenantId, y, 'EXPENSE'),
    ]);

    return {
      year: y,
      month: m,
      position,
      deadlines,
      risk,
      documents: {
        needsReview: Number(documents?.needs_review ?? 0),
        approved: Number(documents?.approved ?? 0),
        total: Number(documents?.total ?? 0),
      },
      payroll: payroll ? { ...payroll, totals: payroll.totals } : null,
      property: {
        outstanding: toAmount(propertySummary?.outstanding),
        assessed: toAmount(propertySummary?.assessed),
      },
      series: { revenue: revenueSeries, expenses: expenseSeries },
    };
  }

  private async monthlySeries(tenantId: string, year: number, direction: 'INCOME' | 'EXPENSE') {
    const rows = await this.db.query<{ month: string; total: string }>(
      `select to_char(occurred_on, 'MM') as month, coalesce(sum(net_amount),0) as total
         from ledger_entries
        where tenant_id = $1 and direction = $2 and extract(year from occurred_on) = $3
        group by 1 order by 1`,
      [tenantId, direction, year],
    );
    const map = new Map(rows.map((r) => [r.month, toAmount(r.total)]));
    return Array.from({ length: 12 }, (_, i) => {
      const key = String(i + 1).padStart(2, '0');
      return { month: i + 1, amount: map.get(key) ?? 0 };
    });
  }

  catalog(locale: string = 'en') {
    const sq = locale === 'sq';
    return [
      {
        code: 'vat_summary',
        title: sq ? 'Përmbledhje e TVSH-së për periudhën' : 'VAT summary for the period',
        description: sq
          ? 'TVSH e dalë, TVSH e zbritshme, TVSH e pazbritshme dhe pozicioni neto me llogaritjen hap pas hapi.'
          : 'Output VAT, deductible input VAT, blocked VAT and the net position with the derivation.',
        format: ['json', 'csv'],
      },
      {
        code: 'profit_and_loss',
        title: sq ? 'Përmbledhje e fitimit dhe humbjes' : 'Profit and loss summary',
        description: sq
          ? 'Të ardhurat dhe shpenzimet sipas llogarisë, të ndara në të zbritshme dhe të pazbritshme.'
          : 'Revenue and expenses by account with deductible and non-deductible split.',
        format: ['json', 'csv'],
      },
      {
        code: 'obligations_aging',
        title: sq ? 'Detyrimet dhe vjetërsia' : 'Obligations and ageing',
        description: sq
          ? 'Detyrime të hapura, pjesërisht të paguara dhe të vonuara, me ditët e vonesës.'
          : 'Open, partially paid and overdue obligations with days past due.',
        format: ['json', 'csv'],
      },
      {
        code: 'payroll_summary',
        title: sq ? 'Përmbledhje e pagave' : 'Payroll summary',
        description: sq
          ? 'Bruto, kontribute, tatim i mbajtur dhe neto për çdo të punësuar në një listë pagese.'
          : 'Gross, contributions, withheld tax and net per employee for a payroll run.',
        format: ['json', 'csv'],
      },
      {
        code: 'property_tax',
        title: sq ? 'Raporti i tatimit në pronë' : 'Property tax report',
        description: sq
          ? 'Shumat e vlerësuara, të llogaritura dhe të paguara për çdo pronë, me diferencat.'
          : 'Assessed, computed and paid amounts per property with variances.',
        format: ['json', 'csv'],
      },
      {
        code: 'risk_register',
        title: sq ? 'Regjistri i rrezikut' : 'Risk register',
        description: sq
          ? 'Mospërputhjet e hapura dhe të zgjidhura, me arsyen e vendimit.'
          : 'Open and resolved possible inconsistencies with rationale.',
        format: ['json', 'csv'],
      },
      {
        code: 'tax_position',
        title: sq ? 'Pasqyra e pozicionit tatimor' : 'Tax position statement',
        description: sq ? 'Pozicioni nga fillimi i vitit për të gjitha llojet e tatimeve.' : 'Year-to-date position across all tax types.',
        format: ['json', 'csv'],
      },
      {
        code: 'audit_trail',
        title: sq ? 'Nxjerrje e gjurmës së auditimit' : 'Audit trail extract',
        description: sq
          ? 'Regjistrime auditimi në rend kronologjik për organizatën (kërkon leje auditimi).'
          : 'Chronological audit records for the organisation (requires audit permission).',
        format: ['json', 'csv'],
      },
    ];
  }

  async generate(
    principal: Principal,
    code: string,
    params: { year?: number; month?: number; periodStart?: string; periodEnd?: string; runId?: string },
  ) {
    const year = params.year ?? new Date().getUTCFullYear();
    const month = params.month ?? new Date().getUTCMonth() + 1;

    switch (code) {
      case 'vat_summary': {
        const start = params.periodStart ?? `${year}-${String(month).padStart(2, '0')}-01`;
        const end = params.periodEnd ?? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
        const computation = await this.tax.computeVat(principal, { periodStart: start, periodEnd: end });
        return {
          title: `VAT summary ${start} to ${end}`,
          columns: ['Line', 'Amount'],
          rows: computation.result.lines.map((l) => [l.label, l.amount.toFixed(2)]),
          totals: { payable: computation.result.totalDue, dueDate: computation.result.dueDate },
          derivation: computation.result.steps,
          citations: computation.result.citations,
          usesUnverifiedRules: computation.result.usesUnverifiedRules,
        };
      }
      case 'profit_and_loss': {
        const rows = await this.db.query<{ account_code: string; account_label: string; direction: string; net: string; vat: string; entries: string }>(
          `select account_code, max(account_label) as account_label, direction,
                  sum(net_amount) as net, sum(vat_amount) as vat, count(*) as entries
             from ledger_entries
            where tenant_id = $1 and occurred_on between $2 and $3
            group by account_code, direction order by direction, account_code`,
          [principal.tenantId, `${year}-01-01`, `${year}-12-31`],
        );
        const revenue = round2(rows.filter((r) => r.direction === 'INCOME').reduce((a, r) => a + toAmount(r.net), 0));
        const expenses = round2(rows.filter((r) => r.direction === 'EXPENSE').reduce((a, r) => a + toAmount(r.net), 0));
        return {
          title: `Profit and loss ${year}`,
          columns: ['Account', 'Description', 'Entries', 'Net', 'VAT'],
          rows: rows.map((r) => [r.account_code, r.account_label, r.entries, toAmount(r.net).toFixed(2), toAmount(r.vat).toFixed(2)]),
          totals: { revenue, expenses, result: round2(revenue - expenses) },
        };
      }
      case 'obligations_aging': {
        await this.obligations.refreshStatuses(principal.tenantId);
        const rows = await this.db.query<Record<string, unknown>>(
          `select o.tax_type, o.reference, o.amount, o.paid_amount, o.amount - o.paid_amount as balance,
                  o.due_date, o.status, (current_date - o.due_date) as days_past_due
             from obligations o where o.tenant_id = $1 order by o.due_date`,
          [principal.tenantId],
        );
        return {
          title: 'Obligations and ageing',
          columns: ['Tax', 'Reference', 'Amount', 'Paid', 'Balance', 'Due date', 'Status', 'Days past due'],
          rows: rows.map((r) => [
            r.tax_type,
            r.reference ?? '',
            toAmount(r.amount).toFixed(2),
            toAmount(r.paid_amount).toFixed(2),
            toAmount(r.balance).toFixed(2),
            r.due_date,
            r.status,
            r.days_past_due,
          ]),
          totals: await this.obligations.totals(principal.tenantId),
        };
      }
      case 'payroll_summary': {
        const run = params.runId
          ? await this.db.one<Record<string, unknown>>('select * from payroll_runs where id = $1 and tenant_id = $2', [params.runId, principal.tenantId])
          : await this.db.one<Record<string, unknown>>(
              'select * from payroll_runs where tenant_id = $1 order by year desc, month desc limit 1',
              [principal.tenantId],
            );
        if (!run) throw AppError.notFound('NO_PAYROLL', 'No payroll run exists yet');
        const payslips = await this.db.query<Record<string, unknown>>(
          `select e.full_name, p.gross, p.employee_pension, p.income_tax, p.net, p.employer_pension
             from payslips p join employees e on e.id = p.employee_id where p.payroll_run_id = $1 order by e.full_name`,
          [run.id],
        );
        return {
          title: `Payroll ${run.year}-${String(run.month).padStart(2, '0')}`,
          columns: ['Employee', 'Gross', 'Employee pension', 'Income tax', 'Net', 'Employer pension'],
          rows: payslips.map((p) => [
            p.full_name,
            toAmount(p.gross).toFixed(2),
            toAmount(p.employee_pension).toFixed(2),
            toAmount(p.income_tax).toFixed(2),
            toAmount(p.net).toFixed(2),
            toAmount(p.employer_pension).toFixed(2),
          ]),
          totals: run.totals,
        };
      }
      case 'property_tax': {
        const rows = await this.db.query<Record<string, unknown>>(
          `select p.label, p.address, b.year, b.installment, b.assessed_amount, b.computed_amount, b.variance,
                  b.paid_amount, b.due_date, b.status
             from property_tax_bills b join properties p on p.id = b.property_id
            where b.tenant_id = $1 and b.year = $2 order by p.label, b.installment`,
          [principal.tenantId, year],
        );
        return {
          title: `Property tax ${year}`,
          columns: ['Property', 'Address', 'Year', 'Installment', 'Assessed', 'Computed', 'Variance', 'Paid', 'Due', 'Status'],
          rows: rows.map((r) => [
            r.label,
            r.address,
            r.year,
            r.installment,
            toAmount(r.assessed_amount).toFixed(2),
            r.computed_amount === null ? '' : toAmount(r.computed_amount).toFixed(2),
            r.variance === null ? '' : toAmount(r.variance).toFixed(2),
            toAmount(r.paid_amount).toFixed(2),
            r.due_date,
            r.status,
          ]),
          totals: {
            assessed: round2(rows.reduce((a, r) => a + toAmount(r.assessed_amount), 0)),
            paid: round2(rows.reduce((a, r) => a + toAmount(r.paid_amount), 0)),
          },
        };
      }
      case 'risk_register': {
        const signals = await this.risk.list(principal);
        return {
          title: 'Risk register',
          columns: ['Code', 'Category', 'Severity', 'Score', 'Title', 'Status', 'Detected'],
          rows: signals.map((s) => [s.code, s.category, s.severity, s.score, s.title, s.status, s.detected_at]),
          totals: { open: signals.filter((s) => s.status === 'OPEN').length },
        };
      }
      case 'tax_position': {
        const position = await this.tax.position(principal.tenantId, year, month);
        return {
          title: `Tax position ${year}`,
          columns: ['Measure', 'Value'],
          rows: [
            ['Revenue year to date', position.revenueYtd.toFixed(2)],
            ['Expenses year to date', position.expensesYtd.toFixed(2)],
            ['Output VAT year to date', position.vatOutputYtd.toFixed(2)],
            ['Deductible input VAT year to date', position.vatInputYtd.toFixed(2)],
            ['VAT position year to date', position.vatPositionYtd.toFixed(2)],
            ['Outstanding obligations', position.obligations.outstanding.toFixed(2)],
            ['Overdue obligations', position.obligations.overdue.toFixed(2)],
            ['Settled obligations', position.obligations.settled.toFixed(2)],
          ],
          totals: position.obligations,
        };
      }
      case 'audit_trail': {
        if (!principal.permissions.includes('audit:read')) {
          throw AppError.forbidden('PERMISSION_DENIED', 'Your role cannot export the audit trail');
        }
        const records = await this.audit.list({ tenantId: principal.tenantId, limit: 200 });
        return {
          title: 'Audit trail extract',
          columns: ['When', 'Actor', 'Action', 'Entity', 'Outcome'],
          rows: records.map((r) => [r.created_at, r.actor_email ?? r.actor_kind, r.action, `${r.entity_type ?? ''} ${String(r.entity_id ?? '').slice(0, 8)}`, r.outcome]),
          totals: { records: records.length },
        };
      }
      default:
        throw AppError.badRequest('REPORT_UNKNOWN', `Unknown report ${code}`);
    }
  }

  toCsv(report: { columns: string[]; rows: unknown[][] }): string {
    const escape = (value: unknown): string => {
      const str = String(value ?? '');
      return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    return [report.columns.map(escape).join(','), ...report.rows.map((row) => row.map(escape).join(','))].join('\n');
  }
}
