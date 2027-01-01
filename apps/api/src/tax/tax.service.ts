import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { PeriodsService } from '../core/periods.service';
import { RulesService } from '../rules/rules.service';
import { ObligationsService } from '../payments/obligations.service';
import { LocalizableResult, localizeTaxResult } from './tax.localize';
import { AppError } from '../common/errors';
import { round2, toAmount, toRate } from '../common/money';
import { Principal } from '../rbac/request-context';
import { computeCit, computePit, computePropertyTax, computeVat } from './engine/kernel';
import { TaxResult, VatLineInput } from './engine/types';

export interface ComputedResponse {
  computationId: string;
  result: TaxResult;
  obligationId?: string | null;
}

@Injectable()
export class TaxService {
  private readonly logger = new Logger('Tax');

  constructor(
    private readonly db: DatabaseService,
    private readonly rules: RulesService,
    private readonly periods: PeriodsService,
    private readonly obligations: ObligationsService,
    private readonly audit: AuditService,
  ) {}

  /* ------------------------------------------------------------------ VAT -- */

  async computeVat(principal: Principal, input: { periodStart: string; periodEnd: string; jurisdiction?: string }): Promise<ComputedResponse> {
    this.assertRange(input.periodStart, input.periodEnd);
    const pack = await this.rules.resolveForDate(input.jurisdiction ?? 'XK', input.periodEnd);

    const rows = await this.db.query<{
      direction: 'INCOME' | 'EXPENSE';
      vat_category: VatLineInput['category'];
      deductible: boolean;
      net: string;
      description: string | null;
    }>(
      `select direction, vat_category, deductible, sum(net_amount) as net, min(description) as description
         from ledger_entries
        where tenant_id = $1 and occurred_on between $2 and $3
        group by direction, vat_category, deductible
        order by direction, vat_category`,
      [principal.tenantId, input.periodStart, input.periodEnd],
    );

    const sales: VatLineInput[] = rows
      .filter((r) => r.direction === 'INCOME')
      .map((r) => ({ net: toAmount(r.net), category: r.vat_category }));
    const purchases: VatLineInput[] = rows
      .filter((r) => r.direction === 'EXPENSE')
      .map((r) => ({
        net: toAmount(r.net),
        category: r.vat_category,
        deductible: r.deductible,
        blocked: !r.deductible,
        description: r.description ?? undefined,
      }));

    const result = computeVat(pack, { periodStart: input.periodStart, periodEnd: input.periodEnd, sales, purchases });
    return this.localizeResponse(await this.persist(principal, result, input.periodStart, input.periodEnd), principal.locale);
  }

  /* ------------------------------------------------------------------ CIT -- */

  async computeCit(principal: Principal, input: { year: number; jurisdiction?: string }): Promise<ComputedResponse> {
    const periodStart = `${input.year}-01-01`;
    const periodEnd = `${input.year}-12-31`;
    const pack = await this.rules.resolveForDate(input.jurisdiction ?? 'XK', periodEnd);

    const totals = await this.db.one<{
      revenue: string;
      deductible: string;
      non_deductible: string;
    }>(
      `select
         coalesce(sum(case when direction = 'INCOME' then net_amount else 0 end), 0) as revenue,
         coalesce(sum(case when direction = 'EXPENSE' and deductible then net_amount else 0 end), 0) as deductible,
         coalesce(sum(case when direction = 'EXPENSE' and not deductible then net_amount else 0 end), 0) as non_deductible
       from ledger_entries where tenant_id = $1 and occurred_on between $2 and $3`,
      [principal.tenantId, periodStart, periodEnd],
    );

    const prepayments = await this.db.one<{ paid: string }>(
      `select coalesce(sum(m.allocated_amount), 0) as paid
         from payment_matches m
         join obligations o on o.id = m.obligation_id
        where o.tenant_id = $1 and o.tax_type = 'CIT' and o.period_start >= $2 and o.period_end <= $3`,
      [principal.tenantId, periodStart, periodEnd],
    );

    const result = computeCit(pack, {
      periodStart,
      periodEnd,
      revenue: toAmount(totals?.revenue),
      deductibleExpenses: toAmount(totals?.deductible),
      nonDeductibleExpenses: toAmount(totals?.non_deductible),
      lossCarryForward: 0,
      prepayments: toAmount(prepayments?.paid),
      annualTurnover: toAmount(totals?.revenue),
    });
    return this.localizeResponse(await this.persist(principal, result, periodStart, periodEnd), principal.locale);
  }

  /* ------------------------------------------------------------------ PIT -- */

  async computePit(principal: Principal, input: { year: number; jurisdiction?: string }): Promise<ComputedResponse> {
    const periodStart = `${input.year}-01-01`;
    const periodEnd = `${input.year}-12-31`;
    const pack = await this.rules.resolveForDate(input.jurisdiction ?? 'XK', periodEnd);

    const incomes = await this.db.query<{ category: string; gross: string; withheld: string; contributions: string }>(
      `select category, sum(gross_amount) as gross, sum(withheld_tax) as withheld, sum(contributions_paid) as contributions
         from income_sources where tenant_id = $1 and year = $2
        group by category`,
      [principal.tenantId, input.year],
    );

    const deductions = await this.db.one<{ amount: string }>(
      `select coalesce(sum(amount), 0) as amount from deduction_claims
        where tenant_id = $1 and year = $2 and status = 'ACCEPTED'`,
      [principal.tenantId, input.year],
    );

    const result = computePit(pack, {
      year: input.year,
      periodStart,
      periodEnd,
      incomes: incomes.map((i) => ({
        category: i.category,
        gross: toAmount(i.gross),
        withheld: toAmount(i.withheld),
        contributions: toAmount(i.contributions),
      })),
      deductions: toAmount(deductions?.amount),
    });
    return this.localizeResponse(await this.persist(principal, result, periodStart, periodEnd), principal.locale);
  }

  /* ------------------------------------------------------------- property -- */

  async computePropertyTax(
    principal: Principal,
    input: { propertyId: string; year: number; jurisdiction?: string },
  ): Promise<ComputedResponse & { property: Record<string, unknown> }> {
    const property = await this.db.one<{
      id: string;
      label: string;
      municipality_id: string;
      category: 'RESIDENTIAL' | 'COMMERCIAL' | 'AGRICULTURAL' | 'CONSTRUCTION_LAND' | 'OTHER';
      zone: string;
      area_m2: string;
      valuation_base: string;
      ownership_share: string;
      is_primary_residence: boolean;
      valuation_source: string | null;
    }>(
      `select id, label, municipality_id, category, zone, area_m2, valuation_base, ownership_share,
              is_primary_residence, valuation_source
         from properties where id = $1 and tenant_id = $2 and status = 'ACTIVE'`,
      [input.propertyId, principal.tenantId],
    );
    if (!property) throw AppError.notFound('PROPERTY_NOT_FOUND', 'Property not found');

    const rateRow = await this.db.one<{ rate: string; min_rate: string; max_rate: string; legal_reference: string; zone: string; source_document: string | null }>(
      `select rate, min_rate, max_rate, legal_reference, zone, source_document
         from municipality_rate_tables
        where municipality_id = $1 and year = $2 and category = $3 and zone = $4`,
      [property.municipality_id, input.year, property.category, property.zone],
    );
    if (!rateRow) {
      throw AppError.unprocessable(
        'PROPERTY_RATE_MISSING',
        `No published rate exists for ${property.category.toLowerCase()} property in zone ${property.zone} for ${input.year}. The municipality must publish its rate table; the platform does not invent rates.`,
      );
    }

    const pack = await this.rules.resolveForDate(input.jurisdiction ?? 'XK', `${input.year}-12-31`);
    const result = computePropertyTax(pack, {
      periodStart: `${input.year}-01-01`,
      periodEnd: `${input.year}-12-31`,
      year: input.year,
      label: property.label,
      category: property.category,
      areaM2: toAmount(property.area_m2),
      valuationBase: toAmount(property.valuation_base),
      ownershipShare: toAmount(property.ownership_share) || 1,
      isPrimaryResidence: property.is_primary_residence,
      rateInfo: {
        rate: toRate(rateRow.rate),
        minRate: toRate(rateRow.min_rate),
        maxRate: toRate(rateRow.max_rate),
        legalReference: rateRow.legal_reference,
        zone: rateRow.zone,
        source: rateRow.source_document ?? 'municipal decision',
      },
    });

    // Tag the result with the property so bills can be matched to it later.
    result.meta = { ...result.meta, propertyId: property.id, propertyLabel: property.label };
    const persisted = await this.persist(principal, result, `${input.year}-01-01`, `${input.year}-12-31`);

    // Recompute the variance of any bill already registered for this property.
    await this.db.query(
      `update property_tax_bills
          set computed_amount = $3,
              variance = $3 - assessed_amount
        where property_id = $1 and year = $2 and status <> 'CANCELLED'`,
      [property.id, input.year, result.totalDue],
    );

    return {
      ...this.localizeResponse(persisted, principal.locale),
      property: property as unknown as Record<string, unknown>,
    };
  }

  /* ------------------------------------------------------------ persistence -- */

  /**
   * The kernel speaks English and the database keeps exactly what it produced;
   * this is the last step before the response leaves the API.
   */
  private localizeResponse(response: ComputedResponse, locale: string): ComputedResponse {
    return { ...response, result: localizeTaxResult(response.result, locale) };
  }

  private async persist(principal: Principal, result: TaxResult, periodStart: string, periodEnd: string): Promise<ComputedResponse> {
    const range = this.periods.monthRange(periodStart, periodEnd);
    const fiscalPeriod = await this.periods.ensure(principal.tenantId, range.year, range.month);

    const computation = await this.db.one<{ id: string }>(
      `insert into tax_computations
        (tenant_id, tax_type, period_start, period_end, rule_pack_id, rule_pack_hash,
         inputs, result, steps, total_due, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [
        principal.tenantId,
        result.taxType,
        periodStart,
        periodEnd,
        result.rulePackId,
        result.rulePackHash,
        JSON.stringify({ periodStart, periodEnd }),
        JSON.stringify(result),
        JSON.stringify(result.steps),
        result.totalDue,
        principal.userId,
      ],
    );

    let obligationId: string | null = null;
    if (result.totalDue > 0 && result.dueDate) {
      const obligation = await this.obligations.upsertForSource({
        tenantId: principal.tenantId,
        taxType: result.taxType,
        periodStart,
        periodEnd,
        amount: result.totalDue,
        dueDate: result.dueDate,
        authority: result.taxType === 'PROPERTY' ? 'MUNICIPALITY' : 'TAX_ADMINISTRATION',
        sourceType: 'FISCAL_PERIOD',
        sourceId: fiscalPeriod.id,
        reference: `${result.taxType}/${periodStart.slice(0, 7)}`,
        municipalityId: null,
      });
      obligationId = obligation.id;
    }

    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'tax.computation.created',
      entityType: 'tax_computation',
      entityId: computation!.id,
      after: {
        taxType: result.taxType,
        period: `${periodStart}..${periodEnd}`,
        totalDue: result.totalDue,
        rulePack: result.rulePackVersion,
        usesUnverifiedRules: result.usesUnverifiedRules,
      },
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return { computationId: computation!.id, result, obligationId };
  }

  private assertRange(start: string, end: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      throw AppError.badRequest('PERIOD_INVALID', 'Periods must be ISO dates (YYYY-MM-DD)');
    }
    if (new Date(start) > new Date(end)) {
      throw AppError.badRequest('PERIOD_INVALID', 'The period start must be before the period end');
    }
  }

  /* -------------------------------------------------------------- queries -- */

  async listComputations(tenantId: string, options: { taxType?: string; limit?: number } = {}) {
    const values: unknown[] = [tenantId];
    let filter = 'tenant_id = $1';
    if (options.taxType) {
      values.push(options.taxType);
      filter += ` and tax_type = $${values.length}`;
    }
    values.push(options.limit ?? 50);
    return this.db.query(
      `select id, tax_type, period_start, period_end, total_due, rule_pack_id, status, created_at
         from tax_computations where ${filter} order by period_start desc, created_at desc limit $${values.length}`,
      values,
    );
  }

  async getComputation(tenantId: string, id: string, locale: string = 'en') {
    const row = await this.db.one<{ result: TaxResult; steps: unknown; id: string; created_at: string }>(
      `select id, result, steps, total_due, period_start, period_end, tax_type, rule_pack_hash, created_at
         from tax_computations where id = $1 and tenant_id = $2`,
      [id, tenantId],
    );
    if (!row) throw AppError.notFound('COMPUTATION_NOT_FOUND', 'Computation not found');
    if (locale !== 'sq') return row;
    const steps = Array.isArray(row.steps) ? (row.steps as LocalizableResult['steps']) : undefined;
    const localisedSteps = steps ? localizeTaxResult({ steps }, locale).steps : row.steps;
    return { ...row, result: localizeTaxResult(row.result, locale), steps: localisedSteps };
  }

  /** Aggregate tax position used by the dashboard. */
  async position(tenantId: string, year: number, month: number) {
    const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
    const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const yearStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;

    const ledger = await this.db.one<{
      revenue: string;
      expenses: string;
      output_vat: string;
      input_vat: string;
    }>(
      `select
         coalesce(sum(case when direction='INCOME' then net_amount else 0 end),0) as revenue,
         coalesce(sum(case when direction='EXPENSE' then net_amount else 0 end),0) as expenses,
         coalesce(sum(case when direction='INCOME' then vat_amount else 0 end),0) as output_vat,
         coalesce(sum(case when direction='EXPENSE' and deductible then vat_amount else 0 end),0) as input_vat
       from ledger_entries where tenant_id = $1 and occurred_on between $2 and $3`,
      [tenantId, yearStart, yearEnd],
    );

    const latestVat = await this.db.one<{ id: string; total_due: string; period_end: string; result: TaxResult }>(
      `select id, total_due, period_end, result from tax_computations
        where tenant_id = $1 and tax_type = 'VAT' order by period_end desc limit 1`,
      [tenantId],
    );

    const latestCit = await this.db.one<{ id: string; total_due: string; result: TaxResult }>(
      `select id, total_due, result from tax_computations
        where tenant_id = $1 and tax_type = 'CIT' order by period_end desc limit 1`,
      [tenantId],
    );

    const obligations = await this.obligations.totals(tenantId);

    const nextObligation = await this.db.one<{ id: string; tax_type: string; amount: string; due_date: string }>(
      `select id, tax_type, amount, due_date from obligations
        where tenant_id = $1 and status in ('OPEN','PARTIAL','OVERDUE')
        order by due_date asc limit 1`,
      [tenantId],
    );

    const openSignals = await this.db.one<{ count: string }>(
      `select count(*) as count from risk_signals where tenant_id = $1 and status = 'OPEN'`,
      [tenantId],
    );

    return {
      year,
      month,
      monthStart,
      monthEnd,
      revenueYtd: toAmount(ledger?.revenue),
      expensesYtd: toAmount(ledger?.expenses),
      vatOutputYtd: toAmount(ledger?.output_vat),
      vatInputYtd: toAmount(ledger?.input_vat),
      vatPositionYtd: round2(toAmount(ledger?.output_vat) - toAmount(ledger?.input_vat)),
      latestVat: latestVat
        ? { id: latestVat.id, amount: toAmount(latestVat.total_due), periodEnd: latestVat.period_end, dueDate: latestVat.result?.dueDate ?? null }
        : null,
      latestCit: latestCit ? { id: latestCit.id, amount: toAmount(latestCit.total_due), dueDate: latestCit.result?.dueDate ?? null } : null,
      obligations,
      nextObligation: nextObligation
        ? {
            id: nextObligation.id,
            taxType: nextObligation.tax_type,
            amount: toAmount(nextObligation.amount),
            dueDate: nextObligation.due_date,
          }
        : null,
      openRiskSignals: Number(openSignals?.count ?? 0),
    };
  }

  async upcomingDeadlines(tenantId: string, limit = 8) {
    await this.obligations.refreshStatuses(tenantId);
    return this.db.query(
      `select o.id, o.tax_type, o.amount, o.paid_amount, o.due_date, o.status, o.authority,
              (o.due_date - current_date) as days_remaining
         from obligations o
        where o.tenant_id = $1 and o.status in ('OPEN','PARTIAL','OVERDUE')
        order by o.due_date asc limit $2`,
      [tenantId, limit],
    );
  }
}
