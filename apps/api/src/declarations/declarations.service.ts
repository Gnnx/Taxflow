import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { TaxService } from '../tax/tax.service';
import { PeriodsService } from '../core/periods.service';
import { RulesService } from '../rules/rules.service';
import { AppError } from '../common/errors';
import { toAmount } from '../common/money';
import { Principal } from '../rbac/request-context';

type DeclarationStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'AMENDED';

@Injectable()
export class DeclarationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly tax: TaxService,
    private readonly periods: PeriodsService,
    private readonly rules: RulesService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Prepares a declaration from a fresh or supplied computation. The totals are
   * always the engine's totals — a user cannot type a declaration figure.
   */
  async prepare(
    principal: Principal,
    input: { taxType: 'VAT' | 'CIT' | 'PIT'; periodStart: string; periodEnd: string; computationId?: string },
  ) {
    let computationId = input.computationId;
    let total = 0;
    let rulePackId: string | null = null;
    let usesUnverifiedRules = false;

    if (!computationId) {
      // Reuse the latest computation for the period when one exists: declaring
      // from a fresh duplicate computation would split the audit trail.
      const existingComputation = await this.db.one<{
        id: string;
        total_due: string;
        rule_pack_id: string;
        result: { usesUnverifiedRules?: boolean };
      }>(
        `select id, total_due, rule_pack_id, result from tax_computations
          where tenant_id = $1 and tax_type = $2 and period_start = $3 and period_end = $4
          order by created_at desc limit 1`,
        [principal.tenantId, input.taxType, input.periodStart, input.periodEnd],
      );

      if (existingComputation) {
        computationId = existingComputation.id;
        total = toAmount(existingComputation.total_due);
        rulePackId = existingComputation.rule_pack_id;
        usesUnverifiedRules = Boolean(existingComputation.result?.usesUnverifiedRules);
      } else {
        const computed =
          input.taxType === 'VAT'
            ? await this.tax.computeVat(principal, { periodStart: input.periodStart, periodEnd: input.periodEnd })
            : input.taxType === 'CIT'
              ? await this.tax.computeCit(principal, { year: Number(input.periodStart.slice(0, 4)) })
              : await this.tax.computePit(principal, { year: Number(input.periodStart.slice(0, 4)) });
        computationId = computed.computationId;
        total = computed.result.totalDue;
        rulePackId = computed.result.rulePackId;
        usesUnverifiedRules = computed.result.usesUnverifiedRules;
      }
    } else {
      const row = await this.db.one<{ total_due: string; rule_pack_id: string; result: { usesUnverifiedRules?: boolean } }>(
        'select total_due, rule_pack_id, result from tax_computations where id = $1 and tenant_id = $2',
        [computationId, principal.tenantId],
      );
      if (!row) throw AppError.notFound('COMPUTATION_NOT_FOUND', 'Computation not found');
      total = toAmount(row.total_due);
      rulePackId = row.rule_pack_id;
      usesUnverifiedRules = Boolean(row.result?.usesUnverifiedRules);
    }

    const existing = await this.db.one<{ id: string }>(
      `select id from declarations where tenant_id = $1 and tax_type = $2 and period_start = $3
         and status not in ('AMENDED','REJECTED') limit 1`,
      [principal.tenantId, input.taxType, input.periodStart],
    );
    if (existing) {
      throw AppError.conflict('DECLARATION_EXISTS', 'A declaration already exists for this period. Open it to review, or amend it.', {
        declarationId: existing.id,
      });
    }

    const declaration = await this.db.one<{ id: string }>(
      `insert into declarations (tenant_id, tax_type, period_start, period_end, status, rule_pack_id,
                                 computation_id, total_declared, prepared_by)
       values ($1,$2,$3,$4,'DRAFT',$5,$6,$7,$8) returning id`,
      [principal.tenantId, input.taxType, input.periodStart, input.periodEnd, rulePackId, computationId, total, principal.userId],
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'declaration.prepared',
      entityType: 'declaration',
      entityId: declaration!.id,
      after: { taxType: input.taxType, period: `${input.periodStart}..${input.periodEnd}`, total, usesUnverifiedRules },
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return { id: declaration!.id, status: 'DRAFT', total, usesUnverifiedRules };
  }

  async list(principal: Principal) {
    const rows = await this.db.query<Record<string, unknown>>(
      `select d.*, u.full_name as prepared_by_name, a.full_name as approved_by_name
         from declarations d
         left join users u on u.id = d.prepared_by
         left join users a on a.id = d.approved_by
        where d.tenant_id = $1 order by d.period_start desc limit 100`,
      [principal.tenantId],
    );
    return rows.map((r) => ({ ...r, total_declared: toAmount(r.total_declared) }));
  }

  async get(principal: Principal, id: string) {
    const declaration = await this.db.one<Record<string, unknown>>(
      `select d.*, u.full_name as prepared_by_name, a.full_name as approved_by_name
         from declarations d
         left join users u on u.id = d.prepared_by
         left join users a on a.id = d.approved_by
        where d.id = $1 and d.tenant_id = $2`,
      [id, principal.tenantId],
    );
    if (!declaration) throw AppError.notFound('DECLARATION_NOT_FOUND', 'Declaration not found');

    const computation = await this.db.one<Record<string, unknown>>(
      'select id, result, steps, total_due, rule_pack_hash from tax_computations where id = $1',
      [declaration.computation_id],
    );
    const pack = declaration.rule_pack_id ? await this.rules.loadById(String(declaration.rule_pack_id)) : null;

    return {
      ...declaration,
      total_declared: toAmount(declaration.total_declared),
      computation,
      rulePack: pack ? { id: pack.id, version: pack.version, verification: pack.verification, hash: pack.hash } : null,
    };
  }

  async submitForReview(principal: Principal, id: string) {
    const declaration = await this.requireStatus(principal, id, ['DRAFT']);
    await this.db.query(`update declarations set status = 'IN_REVIEW', updated_at = now() where id = $1`, [id]);
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'declaration.review.requested',
      entityType: 'declaration',
      entityId: id,
      before: { status: declaration.status },
      after: { status: 'IN_REVIEW' },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id, status: 'IN_REVIEW' };
  }

  async approve(principal: Principal, id: string) {
    const declaration = await this.requireStatus(principal, id, ['DRAFT', 'IN_REVIEW']);
    if (declaration.prepared_by === principal.userId) {
      const others = await this.db.scalar<string>(
        `select count(*) from memberships where tenant_id = $1 and status = 'ACTIVE' and user_id <> $2
           and role in ('BUSINESS_OWNER','ACCOUNTANT_SENIOR','CITIZEN')`,
        [principal.tenantId, principal.userId],
      );
      if (Number(others ?? 0) > 0) {
        throw AppError.forbidden('SOD_VIOLATION', 'The person who prepared this declaration cannot also approve it.');
      }
    }
    await this.db.query(
      `update declarations set status = 'APPROVED', approved_by = $2, updated_at = now() where id = $1`,
      [id, principal.userId],
    );
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'declaration.approved',
      entityType: 'declaration',
      entityId: id,
      before: { status: declaration.status },
      after: { status: 'APPROVED', total: toAmount(declaration.total_declared) },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id, status: 'APPROVED' };
  }

  /**
   * Records a submission. In Phase 1/2 this is a recorded filing (the taxpayer
   * files through the official channel and records the reference). In Phase 3
   * the same call routes through an authorised API integration.
   */
  async submit(principal: Principal, id: string, input: { reference?: string; acknowledgeUnverified?: boolean }) {
    const declaration = await this.requireStatus(principal, id, ['APPROVED']);

    const computation = await this.db.one<{ result: { usesUnverifiedRules?: boolean } }>(
      'select result from tax_computations where id = $1',
      [declaration.computation_id],
    );
    if (computation?.result?.usesUnverifiedRules && !input.acknowledgeUnverified) {
      throw AppError.unprocessable(
        'UNVERIFIED_RULES',
        'This declaration relies on rules that have not been legally verified. Review the citations, then confirm to record the filing.',
        { requiresAcknowledgement: true },
      );
    }

    const reference = input.reference?.trim() || `TF-${String(declaration.tax_type)}-${new Date().getFullYear()}-${id.slice(0, 8).toUpperCase()}`;

    await this.db.tx(async () => {
      await this.db.query(
        `update declarations set status = 'SUBMITTED', submitted_at = now(), reference = $2, updated_at = now() where id = $1`,
        [id, reference],
      );
      const period = this.periods.monthRange(String(declaration.period_start), String(declaration.period_end));
      await this.periods.ensure(principal.tenantId, period.year, period.month);
      await this.db.query(
        `update fiscal_periods set status = 'FILED' where tenant_id = $1 and year = $2 and coalesce(month,0) = coalesce($3,0)`,
        [principal.tenantId, period.year, period.month],
      );
      await this.audit.record({
        tenantId: principal.tenantId,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'declaration.submitted',
        entityType: 'declaration',
        entityId: id,
        after: { reference, total: toAmount(declaration.total_declared) },
        ip: principal.ip,
        requestId: principal.requestId,
      });
    });

    return { id, status: 'SUBMITTED', reference };
  }

  async amend(principal: Principal, id: string, reason: string) {
    const original = await this.requireStatus(principal, id, ['SUBMITTED', 'ACCEPTED']);
    if (!reason?.trim()) throw AppError.badRequest('REASON_REQUIRED', 'Explain why the declaration is being amended');

    const amendment = await this.db.one<{ id: string }>(
      `insert into declarations (tenant_id, tax_type, period_start, period_end, status, rule_pack_id,
                                 computation_id, total_declared, prepared_by)
       values ($1,$2,$3,$4,'DRAFT',$5,$6,$7,$8) returning id`,
      [
        principal.tenantId,
        original.tax_type,
        original.period_start,
        original.period_end,
        original.rule_pack_id,
        original.computation_id,
        original.total_declared,
        principal.userId,
      ],
    );
    await this.db.query(`update declarations set status = 'AMENDED', updated_at = now() where id = $1`, [id]);
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'declaration.amended',
      entityType: 'declaration',
      entityId: amendment!.id,
      before: { originalId: id },
      after: { reason },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id: amendment!.id, status: 'DRAFT', amends: id };
  }

  private async requireStatus(principal: Principal, id: string, allowed: DeclarationStatus[]) {
    const declaration = await this.db.one<{
      id: string;
      status: DeclarationStatus;
      prepared_by: string | null;
      total_declared: string;
      tax_type: string;
      period_start: string;
      period_end: string;
      computation_id: string;
      rule_pack_id: string | null;
    }>('select * from declarations where id = $1 and tenant_id = $2', [id, principal.tenantId]);
    if (!declaration) throw AppError.notFound('DECLARATION_NOT_FOUND', 'Declaration not found');
    if (!allowed.includes(declaration.status)) {
      throw AppError.conflict(
        'INVALID_TRANSITION',
        `A declaration in status ${declaration.status} cannot be moved from here.`,
        { allowed },
      );
    }
    return declaration;
  }
}
