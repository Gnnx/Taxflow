import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { PayrollService } from '../payroll/payroll.service';
import { PropertyService } from '../property/property.service';
import { RISK_NOTICE, localizeSignalText, riskAlertSummary } from './risk.localize';
import { AppError } from '../common/errors';
import { round2, toAmount } from '../common/money';
import { Principal } from '../rbac/request-context';

export interface DetectorFinding {
  code: string;
  category: 'INVOICE' | 'VAT' | 'MARGIN' | 'PAYROLL' | 'TIMING' | 'BEHAVIOUR' | 'SECURITY' | 'PROPERTY';
  severity: 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH';
  score: number;
  title: string;
  explanation: string;
  evidence: Record<string, unknown>;
  subjectType: string;
  subjectId: string | null;
}

const SEVERITY_SCORE: Record<DetectorFinding['severity'], number> = { INFO: 10, LOW: 30, MEDIUM: 55, HIGH: 80 };

/**
 * Risk and inconsistency detection. Every output is descriptive: signals are
 * "possible inconsistencies" requiring human review. The domain model cannot
 * express an accusation, a penalty, or an automatic report to an authority.
 */
@Injectable()
export class RiskService {
  private readonly logger = new Logger('Risk');

  constructor(
    private readonly db: DatabaseService,
    private readonly payroll: PayrollService,
    private readonly property: PropertyService,
    private readonly audit: AuditService,
  ) {}

  private async duplicateInvoices(tenantId: string): Promise<DetectorFinding[]> {
    const rows = await this.db.query<{
      counterparty_normalized: string;
      invoice_number: string;
      occurrences: string;
      total: string;
      ids: string[];
    }>(
      `select counterparty_normalized, invoice_number, count(*) as occurrences,
              sum(net_amount + vat_amount) as total, array_agg(id) as ids
         from ledger_entries
        where tenant_id = $1 and invoice_number is not null and counterparty_normalized is not null
        group by counterparty_normalized, invoice_number
       having count(*) > 1`,
      [tenantId],
    );

    return rows.map((row) => ({
      code: 'DUPLICATE_INVOICE',
      category: 'INVOICE' as const,
      severity: 'HIGH' as const,
      score: 85,
      title: `Invoice ${row.invoice_number} recorded more than once`,
      explanation: `Invoice ${row.invoice_number} from the same supplier appears ${row.occurrences} times in the ledger, totalling €${toAmount(row.total).toFixed(2)}. If both entries are genuine, they should be distinguishable; otherwise one is likely a duplicate expense claim.`,
      evidence: { invoiceNumber: row.invoice_number, occurrences: Number(row.occurrences), total: toAmount(row.total), ledgerEntryIds: row.ids },
      subjectType: 'ledger_entry',
      subjectId: row.ids[0] ?? null,
    }));
  }

  private async sameAmountSameSupplier(tenantId: string): Promise<DetectorFinding[]> {
    const rows = await this.db.query<{ a: string; b: string; counterparty_normalized: string; amount: string; days: string }>(
      `select a.id as a, b.id as b, a.counterparty_normalized, (a.net_amount + a.vat_amount) as amount,
              abs(a.occurred_on - b.occurred_on) as days
         from ledger_entries a join ledger_entries b
           on a.tenant_id = b.tenant_id and a.id < b.id
          and a.counterparty_normalized = b.counterparty_normalized
          and a.counterparty_normalized is not null
          and abs((a.net_amount + a.vat_amount) - (b.net_amount + b.vat_amount)) < 0.01
          and abs(a.occurred_on - b.occurred_on) <= 7
        where a.tenant_id = $1 and a.direction = 'EXPENSE' and (a.invoice_number is null or b.invoice_number is null or a.invoice_number <> b.invoice_number)
        limit 20`,
      [tenantId],
    );

    return rows.map((row) => ({
      code: 'REPEATED_IDENTICAL_AMOUNT',
      category: 'INVOICE' as const,
      severity: 'MEDIUM' as const,
      score: 55,
      title: 'Identical amount from the same supplier within a week',
      explanation: `Two expenses of €${toAmount(row.amount).toFixed(2)} from the same supplier are ${row.days} day(s) apart with different invoice numbers. Recurring bills are normal; identical amounts close together are worth confirming.`,
      evidence: { ledgerEntryIds: [row.a, row.b], amount: toAmount(row.amount), daysApart: Number(row.days) },
      subjectType: 'ledger_entry',
      subjectId: row.a,
    }));
  }

  private async vatCreditPattern(tenantId: string): Promise<DetectorFinding[]> {
    const rows = await this.db.query<{ period_end: string; total_due: string; result: { meta?: { creditCarriedForward?: number } } }>(
      `select period_end, total_due, result from tax_computations
        where tenant_id = $1 and tax_type = 'VAT' order by period_end desc limit 3`,
      [tenantId],
    );
    const credits = rows.filter((r) => Number((r.result?.meta?.creditCarriedForward ?? 0) as number) > 0);
    if (credits.length < 2) return [];
    const total = credits.reduce((a, c) => a + Number(c.result?.meta?.creditCarriedForward ?? 0), 0);

    return [
      {
        code: 'PERSISTENT_VAT_CREDIT',
        category: 'VAT',
        severity: 'MEDIUM',
        score: 60,
        title: 'VAT credit carried forward in consecutive periods',
        explanation: `VAT credits were carried forward in ${credits.length} of the last 3 periods (€${round2(total).toFixed(2)} in total). Persistent credits can be legitimate (exports, zero-rated supplies, seasonal buying) but refund claims attract scrutiny, so keep the supporting documents ready.`,
        evidence: { periods: credits.map((c) => c.period_end), totalCredit: round2(total) },
        subjectType: 'vat_period',
        subjectId: null,
      },
    ];
  }

  private async marginWithoutPayroll(tenantId: string): Promise<DetectorFinding[]> {
    const ledger = await this.db.one<{ revenue: string; expenses: string }>(
      `select coalesce(sum(case when direction='INCOME' then net_amount else 0 end),0) as revenue,
              coalesce(sum(case when direction='EXPENSE' and account_code <> '5200' then net_amount else 0 end),0) as expenses
         from ledger_entries where tenant_id = $1 and occurred_on >= current_date - interval '12 months'`,
      [tenantId],
    );
    const employees = await this.db.scalar<string>('select count(*) from employees where tenant_id = $1', [tenantId]);
    const revenue = toAmount(ledger?.revenue);
    const expenses = toAmount(ledger?.expenses);

    if (revenue > 5000 && expenses / Math.max(revenue, 1) > 0.97 && Number(employees ?? 0) === 0) {
      return [
        {
          code: 'MARGIN_ZERO_WITHOUT_PAYROLL',
          category: 'MARGIN',
          severity: 'MEDIUM',
          score: 55,
          title: 'Expenses almost equal revenue with no employees recorded',
          explanation: `Over the last 12 months revenue is €${revenue.toFixed(2)} and expenses are €${expenses.toFixed(2)} (${((expenses / revenue) * 100).toFixed(1)}%), with no employees registered. This may simply reflect a pass-through business, but it is a pattern tax administrations examine.`,
          evidence: { revenue, expenses, ratio: round2(expenses / Math.max(revenue, 1)), employees: 0 },
          subjectType: 'tenant',
          subjectId: tenantId,
        },
      ];
    }
    return [];
  }

  private async backdatedDocuments(tenantId: string): Promise<DetectorFinding[]> {
    const rows = await this.db.query<{ id: string; filename: string; occurred_on: string; uploaded_at: string; gap: string }>(
      `select l.document_id as id, d.filename, l.occurred_on, d.created_at as uploaded_at, (d.created_at::date - l.occurred_on) as gap
         from ledger_entries l join documents d on d.id = l.document_id
        where l.tenant_id = $1 and (d.created_at::date - l.occurred_on) > 45
        order by gap desc limit 5`,
      [tenantId],
    );
    return rows.map((row) => ({
      code: 'BACKDATED_DOCUMENT',
      category: 'TIMING' as const,
      severity: 'LOW' as const,
      score: 35,
      title: 'Document recorded long after its issue date',
      explanation: `${row.filename} is dated ${row.occurred_on} but was recorded ${row.gap} days later. Late recording is common; repeated occurrences near a period close can affect the period in which VAT is claimed.`,
      evidence: { documentId: row.id, occurredOn: row.occurred_on, uploadedAt: row.uploaded_at, daysLate: Number(row.gap) },
      subjectType: 'document',
      subjectId: row.id,
    }));
  }

  private async repeatedCorrections(tenantId: string): Promise<DetectorFinding[]> {
    const row = await this.db.one<{ count: string }>(
      `select count(*) as count from extractions e join documents d on d.id = e.document_id
        where d.tenant_id = $1 and e.model = 'human-correction'
          and e.created_at >= current_date - interval '90 days'`,
      [tenantId],
    );
    const count = Number(row?.count ?? 0);
    if (count < 5) return [];
    return [
      {
        code: 'REPEATED_EXTRACTION_CORRECTIONS',
        category: 'BEHAVIOUR',
        severity: 'LOW',
        score: 30,
        title: 'Frequent manual corrections to extracted documents',
        explanation: `${count} documents needed manual correction in the last 90 days. This usually means a recurring supplier layout is being read poorly — a quality issue rather than a compliance one, but it raises the chance that a figure was mis-keyed.`,
        evidence: { corrections: count, window: '90 days' },
        subjectType: 'tenant',
        subjectId: tenantId,
      },
    ];
  }

  private async missingSupplierVat(tenantId: string): Promise<DetectorFinding[]> {
    const rows = await this.db.query<{ id: string; counterparty: string; amount: string }>(
      `select id, counterparty, (net_amount + vat_amount) as amount from ledger_entries
        where tenant_id = $1 and direction = 'EXPENSE' and deductible and (counterparty_vat is null or counterparty_vat = '')
          and vat_amount > 0 and (net_amount + vat_amount) > 500
        limit 10`,
      [tenantId],
    );
    return rows.map((row) => ({
      code: 'INPUT_VAT_WITHOUT_SUPPLIER_VAT_NUMBER',
      category: 'VAT' as const,
      severity: 'MEDIUM' as const,
      score: 50,
      title: 'Input VAT claimed on a document without the supplier VAT number',
      explanation: `A purchase of €${toAmount(row.amount).toFixed(2)} from ${row.counterparty ?? 'an unidentified supplier'} carries VAT but no supplier VAT number. Input VAT is deductible only on a compliant invoice, so this credit may be challenged.`,
      evidence: { ledgerEntryId: row.id, amount: toAmount(row.amount), supplier: row.counterparty },
      subjectType: 'ledger_entry',
      subjectId: row.id,
    }));
  }

  async scan(principal: Principal) {
    const findings: DetectorFinding[] = [];
    findings.push(...(await this.duplicateInvoices(principal.tenantId)));
    findings.push(...(await this.sameAmountSameSupplier(principal.tenantId)));
    findings.push(...(await this.vatCreditPattern(principal.tenantId)));
    findings.push(...(await this.marginWithoutPayroll(principal.tenantId)));
    findings.push(...(await this.backdatedDocuments(principal.tenantId)));
    findings.push(...(await this.repeatedCorrections(principal.tenantId)));
    findings.push(...(await this.missingSupplierVat(principal.tenantId)));

    for (const finding of await this.payroll.inconsistencies(principal)) {
      findings.push({
        code: finding.code,
        category: 'PAYROLL',
        severity: finding.severity,
        score: SEVERITY_SCORE[finding.severity],
        title: 'Payroll inconsistency',
        explanation: finding.message,
        evidence: { source: 'payroll' },
        subjectType: 'payroll',
        subjectId: finding.subjectId ?? null,
      });
    }
    for (const finding of await this.property.inconsistencies(principal)) {
      findings.push({
        code: finding.code,
        category: 'PROPERTY',
        severity: finding.severity,
        score: SEVERITY_SCORE[finding.severity],
        title: 'Property tax inconsistency',
        explanation: finding.message,
        evidence: { source: 'property' },
        subjectType: 'property_bill',
        subjectId: finding.subjectId ?? null,
      });
    }

    let created = 0;
    let updated = 0;
    for (const finding of findings) {
      const existing = await this.db.one<{ id: string }>(
        `select id from risk_signals where tenant_id = $1 and code = $2
           and coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce($3::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
         limit 1`,
        [principal.tenantId, finding.code, finding.subjectId],
      );
      if (existing) {
        await this.db.query(
          `update risk_signals set severity = $2, score = $3, title = $4, explanation = $5, evidence = $6, updated_at = now()
            where id = $1 and status = 'OPEN'`,
          [existing.id, finding.severity, finding.score, finding.title, finding.explanation, JSON.stringify(finding.evidence)],
        );
        updated += 1;
      } else {
        await this.db.query(
          `insert into risk_signals (tenant_id, code, category, severity, score, title, explanation, evidence, subject_type, subject_id)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            principal.tenantId,
            finding.code,
            finding.category,
            finding.severity,
            finding.score,
            finding.title,
            finding.explanation,
            JSON.stringify(finding.evidence),
            finding.subjectType,
            finding.subjectId,
          ],
        );
        created += 1;
      }
    }

    const top = findings.sort((a, b) => b.score - a.score).slice(0, 5);
    const aggregate = top.length ? Math.round(top.reduce((a, f) => a + f.score, 0) / top.length) : 0;
    const band = aggregate >= 70 ? 'HIGH' : aggregate >= 50 ? 'MEDIUM' : aggregate >= 30 ? 'LOW' : 'INFO';

    if (created > 0) {
      await this.db.query(
        `insert into risk_alerts (tenant_id, signal_ids, aggregate_score, band, summary)
         values ($1, '{}', $2, $3, $4)`,
        [
          principal.tenantId,
          aggregate,
          band,
          riskAlertSummary(created, (top[0] ? localizeSignalText(top[0], principal.locale).title : undefined), principal.locale),
        ],
      );
    }

    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'risk.scan.completed',
      entityType: 'risk_scan',
      after: { created, updated, aggregateScore: aggregate, band },
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return { created, updated, total: findings.length, aggregateScore: aggregate, band };
  }

  async list(principal: Principal, filters: { status?: string; severity?: string; category?: string } = {}) {
    const values: unknown[] = [principal.tenantId];
    const where = ['tenant_id = $1'];
    if (filters.status) {
      values.push(filters.status);
      where.push(`status = $${values.length}`);
    }
    if (filters.severity) {
      values.push(filters.severity);
      where.push(`severity = $${values.length}`);
    }
    if (filters.category) {
      values.push(filters.category);
      where.push(`category = $${values.length}`);
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `select * from risk_signals where ${where.join(' and ')} order by score desc, detected_at desc limit 200`,
      values,
    );
    return rows.map((row) => localizeSignalText(row as never, principal.locale) as Record<string, unknown>);
  }

  async acknowledge(principal: Principal, id: string, note?: string) {
    return this.resolve(principal, id, 'ACKNOWLEDGED', note);
  }

  async dismiss(principal: Principal, id: string, note?: string) {
    if (!note?.trim()) throw AppError.badRequest('REASON_REQUIRED', 'Explain why this signal is being dismissed');
    return this.resolve(principal, id, 'DISMISSED', note);
  }

  private async resolve(principal: Principal, id: string, status: 'ACKNOWLEDGED' | 'DISMISSED' | 'RESOLVED', note?: string) {
    const signal = await this.db.one<{ id: string; status: string }>(
      'select id, status from risk_signals where id = $1 and tenant_id = $2',
      [id, principal.tenantId],
    );
    if (!signal) throw AppError.notFound('SIGNAL_NOT_FOUND', 'Signal not found');

    await this.db.query(
      `update risk_signals set status = $2, resolution_note = $3, updated_at = now() where id = $1`,
      [id, status, note?.slice(0, 1000) ?? null],
    );
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: `risk.signal.${status.toLowerCase()}`,
      entityType: 'risk_signal',
      entityId: id,
      before: { status: signal.status },
      after: { status, note },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id, status };
  }

  async summary(principal: Principal) {
    const rows = await this.db.query<{ severity: string; count: string }>(
      `select severity, count(*) as count from risk_signals where tenant_id = $1 and status = 'OPEN' group by severity`,
      [principal.tenantId],
    );
    const bySeverity = rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.severity]: Number(r.count) }), {});
    const open = Object.values(bySeverity).reduce((a, b) => a + b, 0);
    const top = await this.db.query(
      `select id, code, category, severity, score, title, explanation, detected_at, status
         from risk_signals where tenant_id = $1 and status = 'OPEN' order by score desc limit 5`,
      [principal.tenantId],
    );
    const aggregate = top.length
      ? Math.round(top.reduce((a, s) => a + Number((s as { score: number }).score), 0) / top.length)
      : 0;
    const band = aggregate >= 70 ? 'HIGH' : aggregate >= 50 ? 'MEDIUM' : aggregate >= 30 ? 'LOW' : 'INFO';

    return {
      openSignals: open,
      bySeverity,
      band,
      score: aggregate,
      top: (top as unknown[]).map((row) => localizeSignalText(row as never, principal.locale)),
      notice: RISK_NOTICE[principal.locale === 'sq' ? 'sq' : 'en'],
    };
  }
}
