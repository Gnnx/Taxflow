import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { TaxService } from '../tax/tax.service';
import { AppError } from '../common/errors';
import { round2, toAmount, toRate } from '../common/money';
import { Principal } from '../rbac/request-context';

/**
 * Property tax module. Deliberately contains no cadastral capability: it works
 * from a valuation base obtained from an official source and a municipal rate
 * table, and it always treats the official bill as the legal document.
 */
@Injectable()
export class PropertyService {
  constructor(
    private readonly db: DatabaseService,
    private readonly tax: TaxService,
    private readonly audit: AuditService,
  ) {}

  async listProperties(principal: Principal) {
    const rows = await this.db.query<Record<string, unknown>>(
      `select p.*, m.name_sq as municipality_name_sq, m.name_en as municipality_name_en
         from properties p join municipalities m on m.id = p.municipality_id
        where p.tenant_id = $1 and p.status <> 'ARCHIVED'
        order by p.label`,
      [principal.tenantId],
    );
    return rows.map((r) => ({
      ...r,
      area_m2: toAmount(r.area_m2),
      valuation_base: toAmount(r.valuation_base),
      ownership_share: toAmount(r.ownership_share),
    }));
  }

  async createProperty(
    principal: Principal,
    input: {
      label: string;
      address: string;
      municipalityId: string;
      category: 'RESIDENTIAL' | 'COMMERCIAL' | 'AGRICULTURAL' | 'CONSTRUCTION_LAND' | 'OTHER';
      zone?: string;
      areaM2: number;
      valuationBase: number;
      valuationYear: number;
      valuationSource?: string;
      ownershipShare?: number;
      isPrimaryResidence?: boolean;
      cadastralReferenceText?: string;
    },
  ) {
    if (!input.label?.trim()) throw AppError.badRequest('LABEL_REQUIRED', 'A label is required');
    if (!(input.areaM2 > 0)) throw AppError.badRequest('AREA_REQUIRED', 'Area must be greater than zero');
    if (!(input.valuationBase > 0)) {
      throw AppError.badRequest('VALUATION_REQUIRED', 'The valuation base from the official source is required');
    }

    const property = await this.db.one<{ id: string }>(
      `insert into properties (tenant_id, municipality_id, label, cadastral_reference_text, address, category, zone,
                               area_m2, valuation_base, valuation_year, valuation_source, ownership_share, is_primary_residence)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
      [
        principal.tenantId,
        input.municipalityId,
        input.label.trim(),
        input.cadastralReferenceText ?? null,
        input.address,
        input.category,
        input.zone ?? 'A',
        input.areaM2,
        input.valuationBase,
        input.valuationYear,
        input.valuationSource ?? 'Official valuation document supplied by the taxpayer',
        input.ownershipShare ?? 1,
        input.isPrimaryResidence ?? false,
      ],
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'property.created',
      entityType: 'property',
      entityId: property!.id,
      after: { label: input.label, category: input.category, valuationBase: input.valuationBase },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id: property!.id };
  }

  async compute(principal: Principal, propertyId: string, year: number) {
    const result = await this.tax.computePropertyTax(principal, { propertyId, year });
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'property.tax.computed',
      entityType: 'property',
      entityId: propertyId,
      after: { year, assessed: result.result.totalDue },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return result;
  }

  async listBills(principal: Principal, year?: number) {
    const values: unknown[] = [principal.tenantId];
    let filter = '';
    if (year) {
      values.push(year);
      filter = ` and b.year = $${values.length}`;
    }
    const rows = await this.db.query<Record<string, unknown>>(
      `select b.*, p.label as property_label, p.address, m.name_sq as municipality_name_sq, m.name_en as municipality_name_en
         from property_tax_bills b
         join properties p on p.id = b.property_id
         join municipalities m on m.id = b.municipality_id
        where b.tenant_id = $1${filter}
        order by b.due_date desc`,
      values,
    );
    return rows.map((r) => ({
      ...r,
      assessed_amount: toAmount(r.assessed_amount),
      computed_amount: r.computed_amount === null ? null : toAmount(r.computed_amount),
      variance: r.variance === null ? null : toAmount(r.variance),
      paid_amount: toAmount(r.paid_amount),
    }));
  }

  /**
   * Registers an official bill. The assessed amount is what the municipality
   * says; the platform only records a variance against its own computation.
   */
  async createBill(
    principal: Principal,
    input: {
      propertyId: string;
      year: number;
      installment?: number;
      assessedAmount: number;
      dueDate: string;
      documentId?: string;
      notes?: string;
    },
  ) {
    const property = await this.db.one<{ id: string; municipality_id: string }>(
      'select id, municipality_id from properties where id = $1 and tenant_id = $2',
      [input.propertyId, principal.tenantId],
    );
    if (!property) throw AppError.notFound('PROPERTY_NOT_FOUND', 'Property not found');
    if (!(input.assessedAmount >= 0)) throw AppError.badRequest('AMOUNT_INVALID', 'Assessed amount must be positive');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate ?? '')) throw AppError.badRequest('DATE_INVALID', 'Due date must be an ISO date');

    const computed = await this.db.one<{ total_due: string }>(
      `select total_due from tax_computations
        where tenant_id = $1 and tax_type = 'PROPERTY' and period_start = $2
          and result->'meta'->>'propertyId' = $3
        order by created_at desc limit 1`,
      [principal.tenantId, `${input.year}-01-01`, property.id],
    );

    const bill = await this.db.one<{ id: string }>(
      `insert into property_tax_bills (tenant_id, property_id, municipality_id, year, installment,
                                       assessed_amount, computed_amount, variance, due_date, document_id, notes)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [
        principal.tenantId,
        property.id,
        property.municipality_id,
        input.year,
        input.installment ?? 1,
        input.assessedAmount,
        computed ? toAmount(computed.total_due) : null,
        computed ? round2(input.assessedAmount - toAmount(computed.total_due)) : null,
        input.dueDate,
        input.documentId ?? null,
        input.notes ?? null,
      ],
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'property.bill.registered',
      entityType: 'property_tax_bill',
      entityId: bill!.id,
      after: { assessedAmount: input.assessedAmount, year: input.year, installment: input.installment ?? 1 },
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return { id: bill!.id };
  }

  async summary(principal: Principal, year: number) {
    const rows = await this.db.query<Record<string, unknown>>(
      `select b.year,
              coalesce(sum(b.assessed_amount),0) as assessed,
              coalesce(sum(b.computed_amount),0) as computed,
              coalesce(sum(b.variance),0) as variance,
              coalesce(sum(case when b.status in ('OPEN','PARTIAL','OVERDUE') then b.assessed_amount - b.paid_amount else 0 end),0) as outstanding,
              count(*) as bills
         from property_tax_bills b
        where b.tenant_id = $1 and b.year = $2
        group by b.year`,
      [principal.tenantId, year],
    );
    const row = rows[0] ?? {};
    return {
      year,
      assessed: toAmount(row.assessed),
      computed: toAmount(row.computed),
      variance: toAmount(row.variance),
      outstanding: toAmount(row.outstanding),
      bills: Number(row.bills ?? 0),
    };
  }

  async rates(municipalityId: string, year: number) {
    const rows = await this.db.query<Record<string, unknown>>(
      `select * from municipality_rate_tables where municipality_id = $1 and year = $2 order by category, zone`,
      [municipalityId, year],
    );
    return rows.map((r) => ({
      ...r,
      rate: toRate(r.rate),
      min_rate: toRate(r.min_rate),
      max_rate: toRate(r.max_rate),
    }));
  }

  async municipalities() {
    return this.db.query('select id, code, name_sq, name_en, region from municipalities order by name_sq');
  }

  /** Findings for the audit agent: bill/computation variance and payment gaps. */
  async inconsistencies(principal: Principal) {
    const findings: { code: string; severity: 'LOW' | 'MEDIUM' | 'HIGH'; message: string; subjectId?: string }[] = [];

    const variances = await this.db.query<Record<string, unknown>>(
      `select b.id, b.year, b.installment, b.assessed_amount, b.computed_amount, b.variance, p.label
         from property_tax_bills b join properties p on p.id = b.property_id
        where b.tenant_id = $1 and b.computed_amount is not null and abs(b.variance) > 1`,
      [principal.tenantId],
    );
    for (const v of variances) {
      findings.push({
        code: 'PROPERTY_BILL_VARIANCE',
        severity: Math.abs(toAmount(v.variance)) > 25 ? 'HIGH' : 'MEDIUM',
        subjectId: String(v.id),
        message: `The official bill for ${v.label} (${v.year}) states €${toAmount(v.assessed_amount).toFixed(2)} while the platform computes €${toAmount(v.computed_amount).toFixed(2)} — a difference of €${toAmount(v.variance).toFixed(2)}. Review the valuation base and the municipality's rate table; the official bill remains the legal document.`,
      });
    }

    const overdue = await this.db.query<Record<string, unknown>>(
      `select id, year, due_date, assessed_amount, paid_amount from property_tax_bills
        where tenant_id = $1 and status in ('OPEN','PARTIAL','OVERDUE') and due_date < current_date`,
      [principal.tenantId],
    );
    for (const row of overdue) {
      findings.push({
        code: 'PROPERTY_BILL_OVERDUE',
        severity: 'LOW',
        subjectId: String(row.id),
        message: `A property tax installment for ${row.year} due on ${row.due_date} is unpaid (€${round2(toAmount(row.assessed_amount) - toAmount(row.paid_amount)).toFixed(2)} outstanding).`,
      });
    }

    return findings;
  }
}
