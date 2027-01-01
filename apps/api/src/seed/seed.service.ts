import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';
import { CONFIG, ConfigService } from '../config/config.service';
import { DatabaseService } from '../db/database.service';
import { StorageService } from '../storage/storage.service';
import { TaxService } from '../tax/tax.service';
import { PayrollService } from '../payroll/payroll.service';
import { PropertyService } from '../property/property.service';
import { DeclarationsService } from '../declarations/declarations.service';
import { PaymentsService } from '../payments/payments.service';
import { ObligationsService } from '../payments/obligations.service';
import { RiskService } from '../risk/risk.service';
import { NotificationsService } from '../notifications/notifications.service';
import { Principal } from '../rbac/request-context';
import { permissionsForRole, Role } from '../rbac/permissions';
import { round2 } from '../common/money';
import { MUNICIPALITIES, RULE_PACK, SUPPLIERS } from './reference-data';
import { buildInvoicePdf } from './pdf';

const DEMO_PASSWORD = 'Taxflow!2026';

/** Deterministic PRNG so the sample dataset is identical on every fresh install. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function monthStart(offsetMonths: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offsetMonths, 1));
}

function monthEnd(offsetMonths: number): Date {
  const start = monthStart(offsetMonths);
  return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
}

@Injectable()
export class SeedService implements OnModuleInit {
  private readonly logger = new Logger('Seed');
  private readonly rng = mulberry32(20260101);

  constructor(
    @Inject(CONFIG) private readonly config: ConfigService,
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly tax: TaxService,
    private readonly payroll: PayrollService,
    private readonly property: PropertyService,
    private readonly declarations: DeclarationsService,
    private readonly payments: PaymentsService,
    private readonly obligations: ObligationsService,
    private readonly risk: RiskService,
    private readonly notifications: NotificationsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.values.seedDemoData) return;
    try {
      const existing = await this.db.scalar<string>('select count(*) from users');
      if (Number(existing ?? 0) > 0) return;
      this.logger.log('Seeding demo dataset…');
      await this.seed();
      this.logger.log('Demo dataset ready');
    } catch (err) {
      this.logger.error(`Seeding failed: ${(err as Error).message}`, (err as Error).stack);
      // Leave no half-built dataset behind: the next boot retries from scratch.
      await this.resetAll().catch(() => undefined);
    }
  }

  /** Wipes every application table (used only to recover a failed seed). */
  private async resetAll(): Promise<void> {
    await this.db.exec(`
      truncate table
        assistant_messages, assistant_conversations, case_notes, cases, data_sharing_grants,
        payment_matches, payments, payment_instructions, obligations, payslips, payroll_runs,
        employment_contracts, employees, property_tax_bills, properties, deduction_claims,
        income_sources, declarations, tax_computations, ledger_entries, extractions, documents,
        fiscal_periods, municipality_rate_tables, tax_rules, rule_packs, risk_signals, risk_alerts,
        notifications, audit_log, jobs, settings, invitations, sessions, engagements,
        memberships, institutions, tenants, municipalities, users, feature_flags, idempotency_keys
      cascade
    `);
    this.logger.warn('Demo dataset reset after a failed seed');
  }

  private hashPassword(): string {
    return bcrypt.hashSync(DEMO_PASSWORD, 10);
  }

  private principalFor(input: {
    tenantId: string;
    userId: string;
    email: string;
    fullName: string;
    role: Role;
    tenantType: Principal['tenantType'];
    tenantName: string;
    institutionId?: string;
  }): Principal {
    return {
      userId: input.userId,
      email: input.email,
      fullName: input.fullName,
      sessionId: 'seed-session',
      mustChangePassword: false,
      tenantId: input.tenantId,
      tenantType: input.tenantType,
      tenantName: input.tenantName,
      role: input.role,
      permissions: permissionsForRole(input.role),
      institutionId: input.institutionId,
      locale: 'sq',
      isImpersonation: false,
      ip: '127.0.0.1',
      userAgent: 'seed',
      requestId: 'seed',
    };
  }

  private async seed(): Promise<void> {
    const municipalityIds = await this.seedMunicipalities();
    const rulePackId = await this.seedRulePack();
    await this.seedRateTables(municipalityIds);
    await this.db.query(
      `insert into feature_flags (key, enabled, description) values
        ('ai_assistant', true, 'Grounded conversational assistant'),
        ('ai_extraction', true, 'Automatic document reading'),
        ('ai_risk_scoring', true, 'Statistical risk scoring in the AI service'),
        ('institutional_dashboard', true, 'Municipal and institutional dashboards')
       on conflict (key) do nothing`,
    );

    /* ------------------------------------------------------------ people -- */

    const admin = await this.createAccount({
      email: 'admin@taxflow.example',
      fullName: 'Doruntina Hoxha',
      role: 'PLATFORM_ADMIN',
      tenantType: 'INSTITUTION',
      legalName: 'TAXFLOW AI Operations',
      municipalityId: municipalityIds.PR,
      institution: { name: 'TAXFLOW AI Operations', kind: 'OTHER_AUTHORISED' },
    });

    const owner = await this.createAccount({
      email: 'besnik.gashi@example.com',
      fullName: 'Besnik Gashi',
      role: 'BUSINESS_OWNER',
      tenantType: 'BUSINESS',
      legalName: 'Besnik Gashi SH.P.K.',
      nui: '811234567',
      vatNumber: 'K811234567',
      vatRegistered: true,
      municipalityId: municipalityIds.PR,
      industry: 'Retail and distribution',
    });

    const citizen = await this.createAccount({
      email: 'arta.krasniqi@example.com',
      fullName: 'Arta Krasniqi',
      role: 'CITIZEN',
      tenantType: 'PERSONAL',
      legalName: 'Arta Krasniqi',
      municipalityId: municipalityIds.PR,
    });

    const accountant = await this.createAccount({
      email: 'lirije.berisha@example.com',
      fullName: 'Lirije Berisha',
      role: 'ACCOUNTANT_SENIOR',
      tenantType: 'ACCOUNTING_FIRM',
      legalName: 'Berisha Accounting',
      nui: '810998877',
      municipalityId: municipalityIds.PR,
    });

    const officer = await this.createAccount({
      email: 'officer@prishtina.gov.example',
      fullName: 'Faton Dema',
      role: 'MUNICIPAL_SUPERVISOR',
      tenantType: 'INSTITUTION',
      legalName: 'Komuna e Prishtinës — Drejtoria e Financave',
      municipalityId: municipalityIds.PR,
      institution: { name: 'Municipality of Pristina', kind: 'MUNICIPALITY' },
    });

    await this.createAccount({
      email: 'auditor@atk.gov.example',
      fullName: 'Mira Zeka',
      role: 'TAX_ADMIN_OFFICER',
      tenantType: 'INSTITUTION',
      legalName: 'Administrata Tatimore e Kosovës',
      municipalityId: municipalityIds.PR,
      institution: { name: 'Tax Administration of Kosovo', kind: 'TAX_ADMINISTRATION' },
    });

    // Accountant firm engagement: the only route into a client tenant.
    await this.db.query(
      `insert into engagements (firm_tenant_id, client_tenant_id, status, scope, created_by)
       values ($1,$2,'ACTIVE',$3,$4)`,
      [accountant.tenantId, owner.tenantId, JSON.stringify({ taxTypes: ['VAT', 'CIT', 'PAYROLL'], years: [2025, 2026] }), accountant.userId],
    );

    const ownerPrincipal = this.principalFor({
      tenantId: owner.tenantId,
      userId: owner.userId,
      email: 'besnik.gashi@example.com',
      fullName: 'Besnik Gashi',
      role: 'BUSINESS_OWNER',
      tenantType: 'BUSINESS',
      tenantName: 'Besnik Gashi SH.P.K.',
    });
    const citizenPrincipal = this.principalFor({
      tenantId: citizen.tenantId,
      userId: citizen.userId,
      email: 'arta.krasniqi@example.com',
      fullName: 'Arta Krasniqi',
      role: 'CITIZEN',
      tenantType: 'PERSONAL',
      tenantName: 'Arta Krasniqi',
    });

    /* ------------------------------------------------- business documents -- */

    await this.seedBusinessDocuments(owner.tenantId, owner.userId);

    /* ----------------------------------------------------------- payroll -- */

    await this.seedEmployees(ownerPrincipal);
    const previousRun = await this.payroll.createRun(ownerPrincipal, monthStart(-1).getUTCFullYear(), monthStart(-1).getUTCMonth() + 1);
    await this.payroll.calculate(ownerPrincipal, previousRun.id);
    await this.payroll.approve(ownerPrincipal, previousRun.id);
    await this.payroll.post(ownerPrincipal, previousRun.id);

    const currentRun = await this.payroll.createRun(ownerPrincipal, monthStart(0).getUTCFullYear(), monthStart(0).getUTCMonth() + 1);
    await this.payroll.calculate(ownerPrincipal, currentRun.id);

    /* --------------------------------------------------------- property -- */

    const commercial = await this.property.createProperty(ownerPrincipal, {
      label: 'Shop — Rr. Agim Ramadani 44',
      address: 'Rr. Agim Ramadani 44, Prishtinë',
      municipalityId: municipalityIds.PR,
      category: 'COMMERCIAL',
      zone: 'A',
      areaM2: 96,
      valuationBase: 96000,
      valuationYear: 2025,
      valuationSource: 'Municipal valuation notice 2025',
      cadastralReferenceText: 'P-2110-3 (as printed on the municipal bill)',
    });

    /* ------------------------------------------------- personal taxpayer -- */

    await this.seedPersonalIncome(citizen.tenantId);
    const flat = await this.property.createProperty(citizenPrincipal, {
      label: 'Flat — Rr. UÇK 12, Prishtinë',
      address: 'Rr. UÇK 12, Prishtinë',
      municipalityId: municipalityIds.PR,
      category: 'RESIDENTIAL',
      zone: 'A',
      areaM2: 78,
      valuationBase: 62000,
      valuationYear: 2025,
      valuationSource: 'Municipal valuation notice 2025',
    });
    const house = await this.property.createProperty(citizenPrincipal, {
      label: 'Family house — Matiqan',
      address: 'Rr. Matiqan, Prishtinë',
      municipalityId: municipalityIds.PR,
      category: 'RESIDENTIAL',
      zone: 'B',
      areaM2: 145,
      valuationBase: 120000,
      valuationYear: 2025,
      valuationSource: 'Municipal valuation notice 2025',
      isPrimaryResidence: true,
    });

    /* ------------------------------------------------------- computations -- */

    const year = new Date().getUTCFullYear();
    for (const offset of [-4, -3, -2, -1]) {
      await this.tax.computeVat(ownerPrincipal, {
        periodStart: iso(monthStart(offset)),
        periodEnd: iso(monthEnd(offset)),
      });
    }
    await this.tax.computeCit(ownerPrincipal, { year });
    await this.tax.computePit(citizenPrincipal, { year });

    const commercialTax = await this.property.compute(ownerPrincipal, commercial.id, year);
    await this.property.createBill(ownerPrincipal, {
      propertyId: commercial.id,
      year,
      installment: 1,
      assessedAmount: commercialTax.result.totalDue,
      dueDate: `${year}-06-30`,
      notes: 'Bill registered from the municipal notice',
    });

    const flatTax = await this.property.compute(citizenPrincipal, flat.id, year);
    await this.property.createBill(citizenPrincipal, {
      propertyId: flat.id,
      year,
      installment: 1,
      assessedAmount: round2(flatTax.result.totalDue + 18.4),
      dueDate: `${year}-06-30`,
      notes: 'Assessed amount taken from the paper bill',
    });
    const houseTax = await this.property.compute(citizenPrincipal, house.id, year);
    await this.property.createBill(citizenPrincipal, {
      propertyId: house.id,
      year,
      installment: 1,
      assessedAmount: houseTax.result.totalDue,
      dueDate: `${year}-06-30`,
    });

    /* ----------------------------------------------------------- payments -- */

    const vatObligations = await this.obligations.listForTenant(owner.tenantId, {});
    const vatSorted = vatObligations.filter((o) => o.tax_type === 'VAT').sort((a, b) => String(a.period_start).localeCompare(String(b.period_start)));
    for (const obligation of vatSorted.slice(0, 2)) {
      await this.payments.recordPayment(ownerPrincipal, {
        obligationId: obligation.id,
        paidOn: iso(new Date(new Date(obligation.due_date).getTime() - 3 * 86_400_000)),
        amount: Number(obligation.amount),
        method: 'BANK_TRANSFER',
        reference: `PAY-${obligation.reference ?? 'VAT'}`,
      });
    }

    const citObligation = vatObligations.find((o) => o.tax_type === 'CIT');
    if (citObligation) {
      await this.payments.recordPayment(ownerPrincipal, {
        obligationId: citObligation.id,
        paidOn: iso(new Date()),
        amount: round2(Number(citObligation.amount) / 2),
        method: 'BANK_TRANSFER',
        reference: 'Prepayment 1',
      });
    }

    const citizenObligations = await this.obligations.listForTenant(citizen.tenantId, {});
    const firstPropertyBill = citizenObligations.find((o) => o.tax_type === 'PROPERTY');
    if (firstPropertyBill) {
      await this.payments.recordPayment(citizenPrincipal, {
        obligationId: firstPropertyBill.id,
        paidOn: iso(new Date()),
        amount: Number(firstPropertyBill.amount),
        method: 'BANK_TRANSFER',
        reference: 'Property tax installment 1',
      });
    }

    /* ----------------------------------------------------- declarations -- */

    const lastMonth = -1;
    const createdAt = await this.declarations.prepare(ownerPrincipal, {
      taxType: 'VAT',
      periodStart: iso(monthStart(lastMonth)),
      periodEnd: iso(monthEnd(lastMonth)),
    });
    await this.declarations.approve(ownerPrincipal, createdAt.id);
    await this.declarations.submit(ownerPrincipal, createdAt.id, { acknowledgeUnverified: true });

    const pendingPeriod = -2;
    const pending = await this.declarations.prepare(ownerPrincipal, {
      taxType: 'VAT',
      periodStart: iso(monthStart(pendingPeriod)),
      periodEnd: iso(monthEnd(pendingPeriod)),
    });
    await this.declarations.approve(ownerPrincipal, pending.id);

    /* ------------------------------------------------------------- risk -- */

    await this.risk.scan(ownerPrincipal);
    await this.risk.scan(citizenPrincipal);

    /* ---------------------------------------------------- notifications -- */

    await this.notifications.sweepDeadlines(owner.tenantId);
    await this.notifications.create(owner.tenantId, {
      kind: 'RISK',
      title: 'Possible inconsistency detected in your invoices',
      body: 'One of your supplier invoices appears to have been recorded twice. Open Risk to review the evidence.',
      titleSq: 'Mospërputhje e mundshme në faturat e tua',
      bodySq: 'Një faturë e furnitorit duket se është regjistruar dy herë. Hap Rrezikun për të parë provat.',
      link: '/app/risk',
    });
    await this.notifications.create(citizen.tenantId, {
      kind: 'PAYMENT',
      title: 'Property tax installment paid',
      body: 'Your first property tax installment has been matched to its obligation.',
      titleSq: 'Kësti i tatimit në pronë u pagua',
      bodySq: 'Kësti i parë i tatimit në pronë u përputh me detyrimin përkatës.',
      link: '/app/property-tax',
    });

    /* ----------------------------------------------------- institutional -- */

    const officerInstitution = await this.db.one<{ id: string }>('select id from institutions where tenant_id = $1', [officer.tenantId]);
    await this.db.query(
      `insert into data_sharing_grants (institution_id, tenant_id, purpose, legal_basis, scope, granted_by, expires_at)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [
        officerInstitution!.id,
        owner.tenantId,
        'Property tax collection monitoring for the 2026 fiscal year',
        'Law 06/L-016 on Property Tax, art. 22 (municipal collection duties)',
        JSON.stringify({ taxTypes: ['PROPERTY'], years: [year] }),
        officer.userId,
        new Date(Date.now() + 1000 * 60 * 60 * 24 * 180),
      ],
    );
    await this.db.query(
      `insert into data_sharing_grants (institution_id, tenant_id, purpose, legal_basis, scope, granted_by, expires_at)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [
        officerInstitution!.id,
        citizen.tenantId,
        'Property tax collection monitoring for the 2026 fiscal year',
        'Law 06/L-016 on Property Tax, art. 22 (municipal collection duties)',
        JSON.stringify({ taxTypes: ['PROPERTY'], years: [year] }),
        officer.userId,
        new Date(Date.now() + 1000 * 60 * 60 * 24 * 180),
      ],
    );

    await this.db.query(
      `insert into cases (institution_id, tenant_id, subject, category, status, priority, assigned_to)
       values ($1,$2,$3,$4,'OPEN','NORMAL',$5)`,
      [
        officerInstitution!.id,
        citizen.tenantId,
        'Property tax bill differs from the municipal calculation',
        'PROPERTY_TAX',
        officer.userId,
      ],
    );

    await this.seedAdditionalTaxpayers(municipalityIds, rulePackId);
  }

  /* ------------------------------------------------------------- helpers -- */

  private async createAccount(input: {
    email: string;
    fullName: string;
    role: Role;
    tenantType: 'BUSINESS' | 'PERSONAL' | 'ACCOUNTING_FIRM' | 'INSTITUTION';
    legalName: string;
    nui?: string;
    vatNumber?: string;
    vatRegistered?: boolean;
    municipalityId?: string;
    industry?: string;
    institution?: { name: string; kind: 'MUNICIPALITY' | 'TAX_ADMINISTRATION' | 'OTHER_AUTHORISED' };
  }): Promise<{ userId: string; tenantId: string; institutionId?: string }> {
    const user = await this.db.one<{ id: string }>(
      `insert into users (email, password_hash, full_name, locale) values ($1,$2,$3,'sq') returning id`,
      [input.email, this.hashPassword(), input.fullName],
    );
    const tenant = await this.db.one<{ id: string }>(
      `insert into tenants (type, legal_name, display_name, nui, vat_number, vat_registered, municipality_id, industry)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [
        input.tenantType,
        input.legalName,
        input.legalName,
        input.nui ?? null,
        input.vatNumber ?? null,
        input.vatRegistered ?? false,
        input.municipalityId ?? null,
        input.industry ?? null,
      ],
    );
    await this.db.query('insert into memberships (user_id, tenant_id, role) values ($1,$2,$3)', [
      user!.id,
      tenant!.id,
      input.role,
    ]);

    let institutionId: string | undefined;
    if (input.institution) {
      const institution = await this.db.one<{ id: string }>(
        `insert into institutions (tenant_id, name, kind, municipality_id) values ($1,$2,$3,$4) returning id`,
        [tenant!.id, input.institution.name, input.institution.kind, input.municipalityId ?? null],
      );
      institutionId = institution!.id;
    }

    await this.db.query(
      `insert into settings (tenant_id, key, value) values ($1,'notifications',$2) on conflict do nothing`,
      [tenant!.id, JSON.stringify({ email: true, deadlines: true, risk: true })],
    );

    return { userId: user!.id, tenantId: tenant!.id, institutionId };
  }

  private async seedMunicipalities(): Promise<Record<string, string>> {
    const ids: Record<string, string> = {};
    for (const m of MUNICIPALITIES) {
      const row = await this.db.one<{ id: string }>(
        `insert into municipalities (code, name_sq, name_en, region) values ($1,$2,$3,$4) returning id`,
        [m.code, m.nameSq, m.nameEn, m.region],
      );
      ids[m.code] = row!.id;
    }
    return ids;
  }

  private async seedRulePack(): Promise<string> {
    const hash = createHash('sha256').update(JSON.stringify(RULE_PACK)).digest('hex');
    const pack = await this.db.one<{ id: string }>(
      `insert into rule_packs (jurisdiction, version, title, effective_from, effective_to, status, verification, hash, legal_refs, notes)
       values ($1,$2,$3,$4,$5,'ACTIVE',$6,$7,$8,$9) returning id`,
      [
        RULE_PACK.jurisdiction,
        RULE_PACK.version,
        RULE_PACK.title,
        RULE_PACK.effectiveFrom,
        RULE_PACK.effectiveTo,
        RULE_PACK.verification,
        hash,
        JSON.stringify(RULE_PACK.legalRefs),
        RULE_PACK.notes,
      ],
    );

    for (const rule of RULE_PACK.rules) {
      await this.db.query(
        `insert into tax_rules (rule_pack_id, code, tax_type, kind, params, legal_reference, description, verification, notes)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          pack!.id,
          rule.code,
          rule.taxType,
          rule.kind,
          JSON.stringify(rule.params),
          rule.legalReference,
          rule.description,
          rule.verification,
          rule.notes ?? null,
        ],
      );
    }
    return pack!.id;
  }

  private async seedRateTables(municipalityIds: Record<string, string>): Promise<void> {
    const year = new Date().getUTCFullYear();
    const table: { code: string; category: string; zone: string; rate: number; min: number; max: number }[] = [
      { code: 'PR', category: 'RESIDENTIAL', zone: 'A', rate: 0.0015, min: 0.0005, max: 0.003 },
      { code: 'PR', category: 'RESIDENTIAL', zone: 'B', rate: 0.001, min: 0.0005, max: 0.003 },
      { code: 'PR', category: 'COMMERCIAL', zone: 'A', rate: 0.002, min: 0.0005, max: 0.005 },
      { code: 'PR', category: 'COMMERCIAL', zone: 'B', rate: 0.0015, min: 0.0005, max: 0.005 },
      { code: 'PR', category: 'AGRICULTURAL', zone: 'A', rate: 0.002, min: 0.002, max: 0.002 },
      { code: 'PR', category: 'CONSTRUCTION_LAND', zone: 'A', rate: 0.004, min: 0.004, max: 0.004 },
      { code: 'PZ', category: 'RESIDENTIAL', zone: 'A', rate: 0.0012, min: 0.0005, max: 0.003 },
      { code: 'PZ', category: 'COMMERCIAL', zone: 'A', rate: 0.0018, min: 0.0005, max: 0.005 },
    ];
    for (const row of table) {
      await this.db.query(
        `insert into municipality_rate_tables (municipality_id, year, category, zone, rate, min_rate, max_rate, legal_reference, source_document)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          municipalityIds[row.code],
          year,
          row.category,
          row.zone,
          row.rate,
          row.min,
          row.max,
          'Law 06/L-016 art. 9; municipal decision on property tax rates',
          `Municipal rate decision ${year}`,
        ],
      );
    }
  }

  private invoiceLines(input: {
    supplier: string;
    supplierVat: string;
    customer: string;
    customerVat: string;
    invoiceNumber: string;
    issueDate: string;
    dueDate: string;
    net: number;
    vatRate: number;
    vatAmount: number;
    total: number;
    description: string;
  }): string[] {
    return [
      'TAXFLOW AI — SAMPLE DOCUMENT',
      'INVOICE / FATURË',
      '',
      `Supplier: ${input.supplier}`,
      `VAT No: ${input.supplierVat}`,
      `Customer: ${input.customer}`,
      `Customer VAT No: ${input.customerVat}`,
      '',
      `Invoice No: ${input.invoiceNumber}`,
      `Date: ${input.issueDate}`,
      `Due Date: ${input.dueDate}`,
      'Currency: EUR',
      '',
      'Description | Qty | Unit Price | Net | VAT% | VAT',
      `${input.description} | 1 | ${input.net.toFixed(2)} | ${input.net.toFixed(2)} | ${(input.vatRate * 100).toFixed(0)} | ${input.vatAmount.toFixed(2)}`,
      '',
      `Subtotal: ${input.net.toFixed(2)}`,
      `VAT ${(input.vatRate * 100).toFixed(0)}%: ${input.vatAmount.toFixed(2)}`,
      `Total: ${input.total.toFixed(2)}`,
      '',
      'Payment method: Bank transfer',
      'IBAN: XK051212012345678906',
    ];
  }

  private async seedBusinessDocuments(tenantId: string, userId: string): Promise<void> {
    const year = new Date().getUTCFullYear();
    let invoiceCounter = 100;

    const insertDocument = async (input: {
      kind: string;
      filename: string;
      lines: string[];
      status: 'APPROVED' | 'NEEDS_REVIEW';
      fields: Record<string, unknown>;
      validations?: unknown[];
      confidence: number;
      direction?: 'INCOME' | 'EXPENSE';
    }) => {
      const buffer = buildInvoicePdf(input.lines);
      const stored = await this.storage.put(tenantId, input.filename, buffer);
      const document = await this.db.one<{ id: string }>(
        `insert into documents (tenant_id, kind, filename, mime_type, size_bytes, sha256, storage_key, status,
                                uploaded_by, approved_by, approved_at)
         values ($1,$2,$3,'application/pdf',$4,$5,$6,$7,$8,$9,$10) returning id`,
        [
          tenantId,
          input.kind,
          input.filename,
          buffer.length,
          stored.sha256,
          stored.key,
          input.status,
          userId,
          input.status === 'APPROVED' ? userId : null,
          input.status === 'APPROVED' ? new Date().toISOString() : null,
        ],
      );

      await this.db.query(
        `insert into extractions (document_id, model, provider, confidence, payload, validations, warnings, raw_text, duration_ms)
         values ($1,'taxflow-extract-v1','local',$2,$3,$4,'[]',$5,420)`,
        [
          document!.id,
          input.confidence,
          JSON.stringify({ fields: input.fields, evidence: [] }),
          JSON.stringify(input.validations ?? []),
          input.lines.join('\n'),
        ],
      );

      if (input.status === 'APPROVED' && input.direction) {
        const fields = input.fields as { subtotal: number; vatAmount: number; vatRate: number; issueDate: string; suggestedCategory: string; supplier: { name: string; vatNumber: string }; invoiceNumber: string; lineItems: { description: string }[] };
        const periodYear = new Date(fields.issueDate).getUTCFullYear();
        const periodMonth = new Date(fields.issueDate).getUTCMonth() + 1;
        let periodRow = await this.db.one<{ id: string }>(
          `select id from fiscal_periods where tenant_id = $1 and year = $2 and month = $3`,
          [tenantId, periodYear, periodMonth],
        );
        if (!periodRow) {
          periodRow = await this.db.one<{ id: string }>(
            `insert into fiscal_periods (tenant_id, year, month) values ($1,$2,$3) returning id`,
            [tenantId, periodYear, periodMonth],
          );
        }
        await this.db.query(
          `insert into ledger_entries (tenant_id, document_id, fiscal_period_id, direction, account_code, account_label,
                                       description, counterparty, counterparty_vat, counterparty_normalized, invoice_number,
                                       net_amount, vat_amount, vat_rate, vat_category, deductible, occurred_on, source, created_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'AI_EXTRACTION',$18)`,
          [
            tenantId,
            document!.id,
            periodRow!.id,
            input.direction,
            fields.suggestedCategory,
            fields.lineItems[0]?.description ?? 'Purchase',
            fields.lineItems[0]?.description ?? 'Purchase',
            fields.supplier.name,
            fields.supplier.vatNumber,
            fields.supplier.name.toLowerCase().replace(/[^a-z0-9]/g, ''),
            fields.invoiceNumber,
            fields.subtotal,
            fields.vatAmount,
            fields.vatRate,
            fields.vatRate >= 0.175 ? 'STANDARD' : fields.vatRate >= 0.07 ? 'REDUCED' : 'ZERO',
            fields.suggestedCategory !== '5090' && fields.suggestedCategory !== '5100',
            fields.issueDate,
            userId,
          ],
        );
      }
      return document!.id;
    };

    for (const offset of [-5, -4, -3, -2, -1, 0]) {
      const start = monthStart(offset);
      const end = monthEnd(offset);
      const isCurrentMonth = offset === 0;

      // Sales invoices
      for (let i = 0; i < 2; i += 1) {
        invoiceCounter += 1;
        const net = round2(4200 + this.rng() * 3200);
        const vat = round2(net * 0.18);
        const issueDay = 3 + i * 9;
        const issueDate = iso(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), Math.min(issueDay, end.getUTCDate()))));
        const fields = {
          documentType: 'INVOICE',
          invoiceNumber: `SR-${year}-${invoiceCounter}`,
          issueDate,
          dueDate: issueDate,
          supplier: { name: 'Besnik Gashi SH.P.K.', vatNumber: 'K811234567', address: 'Rr. Agim Ramadani 44, Prishtinë' },
          customer: { name: i === 0 ? 'Era Market L.L.C' : 'Drita Marketing Agency', vatNumber: i === 0 ? 'K81124567A' : 'K81388900F' },
          currency: 'EUR',
          lineItems: [{ description: i === 0 ? 'Wholesale delivery' : 'Distribution services', quantity: 1, unitPrice: net, netAmount: net, vatRate: 0.18, vatAmount: vat, total: round2(net + vat) }],
          subtotal: net,
          vatAmount: vat,
          total: round2(net + vat),
          vatRate: 0.18,
          paymentMethod: 'Bank transfer',
          iban: 'XK051212012345678906',
          suggestedCategory: '4010',
          suggestedCategoryLabel: 'Sales of goods',
        };
        const pending = isCurrentMonth && i === 1;
        await insertDocument({
          kind: 'INVOICE',
          filename: `sales-${issueDate}-${invoiceCounter}.pdf`,
          lines: this.invoiceLines({
            supplier: 'Besnik Gashi SH.P.K.',
            supplierVat: 'K811234567',
            customer: fields.customer.name,
            customerVat: fields.customer.vatNumber,
            invoiceNumber: fields.invoiceNumber,
            issueDate,
            dueDate: issueDate,
            net,
            vatRate: 0.18,
            vatAmount: vat,
            total: round2(net + vat),
            description: fields.lineItems[0].description,
          }),
          status: pending ? 'NEEDS_REVIEW' : 'APPROVED',
          fields,
          confidence: 0.97,
          direction: pending ? undefined : 'INCOME',
        });
      }

      // Purchase invoices
      const purchaseCount = 5 + Math.floor(this.rng() * 3);
      for (let i = 0; i < purchaseCount; i += 1) {
        invoiceCounter += 1;
        const supplier = SUPPLIERS[Math.floor(this.rng() * SUPPLIERS.length)];
        const net = round2(120 + this.rng() * 900);
        const vat = round2(net * supplier.rate);
        const issueDate = iso(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 2 + Math.floor(this.rng() * (end.getUTCDate() - 2)))));
        const fields = {
          documentType: 'INVOICE',
          invoiceNumber: `INV-${year}-${invoiceCounter}`,
          issueDate,
          dueDate: issueDate,
          supplier: { name: supplier.name, vatNumber: supplier.vat, address: 'Prishtinë, Kosovë' },
          customer: { name: 'Besnik Gashi SH.P.K.', vatNumber: 'K811234567' },
          currency: 'EUR',
          lineItems: [
            {
              description: supplier.label,
              quantity: 1,
              unitPrice: net,
              netAmount: net,
              vatRate: supplier.rate,
              vatAmount: vat,
              total: round2(net + vat),
            },
          ],
          subtotal: net,
          vatAmount: vat,
          total: round2(net + vat),
          vatRate: supplier.rate,
          paymentMethod: 'Bank transfer',
          iban: 'XK051212012345678906',
          suggestedCategory: supplier.category,
          suggestedCategoryLabel: supplier.label,
        };
        const pending = isCurrentMonth && i % 3 === 0;
        await insertDocument({
          kind: 'INVOICE',
          filename: `purchase-${issueDate}-${invoiceCounter}.pdf`,
          lines: this.invoiceLines({
            supplier: supplier.name,
            supplierVat: supplier.vat,
            customer: 'Besnik Gashi SH.P.K.',
            customerVat: 'K811234567',
            invoiceNumber: fields.invoiceNumber,
            issueDate,
            dueDate: issueDate,
            net,
            vatRate: supplier.rate,
            vatAmount: vat,
            total: round2(net + vat),
            description: supplier.label,
          }),
          status: pending ? 'NEEDS_REVIEW' : 'APPROVED',
          fields,
          confidence: 0.9 + this.rng() * 0.08,
          direction: pending ? undefined : 'EXPENSE',
        });

        // One deliberate duplicate so the risk engine has something real to find.
        if (offset === -1 && i === 1) {
          await insertDocument({
            kind: 'INVOICE',
            filename: `purchase-duplicate-${issueDate}-${invoiceCounter}.pdf`,
            lines: this.invoiceLines({
              supplier: supplier.name,
              supplierVat: supplier.vat,
              customer: 'Besnik Gashi SH.P.K.',
              customerVat: 'K811234567',
              invoiceNumber: fields.invoiceNumber,
              issueDate,
              dueDate: issueDate,
              net,
              vatRate: supplier.rate,
              vatAmount: vat,
              total: round2(net + vat),
              description: supplier.label,
            }),
            status: 'APPROVED',
            fields,
            confidence: 0.93,
            direction: 'EXPENSE',
          });
        }
      }
    }

    // A document awaiting review that fails validation, to exercise the review UI.
    const reviewDate = iso(new Date());
    await insertDocument({
      kind: 'INVOICE',
      filename: `purchase-${reviewDate}-199.pdf`,
      lines: this.invoiceLines({
        supplier: 'Hotel Sirius',
        supplierVat: 'K81455677G',
        customer: 'Besnik Gashi SH.P.K.',
        customerVat: 'K811234567',
        invoiceNumber: `INV-${year}-199`,
        issueDate: reviewDate,
        dueDate: reviewDate,
        net: 240,
        vatRate: 0.08,
        vatAmount: 19.2,
        total: 271.2,
        description: 'Client dinner',
      }),
      status: 'NEEDS_REVIEW',
      confidence: 0.72,
      validations: [
        {
          code: 'TOTAL_MISMATCH',
          severity: 'ERROR',
          field: 'total',
          message: 'Net + VAT (259.20) does not equal the stated total (271.20).',
        },
        {
          code: 'LOW_CONFIDENCE',
          severity: 'WARNING',
          message: 'Extraction confidence is 72%. Check every field before approving.',
        },
      ],
      fields: {
        documentType: 'INVOICE',
        invoiceNumber: `INV-${year}-199`,
        issueDate: reviewDate,
        dueDate: reviewDate,
        supplier: { name: 'Hotel Sirius', vatNumber: 'K81455677G', address: 'Prishtinë' },
        customer: { name: 'Besnik Gashi SH.P.K.', vatNumber: 'K811234567' },
        currency: 'EUR',
        lineItems: [{ description: 'Client dinner', quantity: 1, unitPrice: 240, netAmount: 240, vatRate: 0.08, vatAmount: 19.2, total: 271.2 }],
        subtotal: 240,
        vatAmount: 19.2,
        total: 271.2,
        vatRate: 0.08,
        paymentMethod: 'Card',
        iban: null,
        suggestedCategory: '5090',
        suggestedCategoryLabel: 'Representation and hospitality',
      },
    });
  }

  private async seedEmployees(principal: Principal): Promise<void> {
    const employees = [
      { fullName: 'Albulena Morina', position: 'Finance manager', gross: 1650 },
      { fullName: 'Driton Kelmendi', position: 'Sales lead', gross: 1250 },
      { fullName: 'Njomza Shala', position: 'Warehouse supervisor', gross: 820 },
      { fullName: 'Endrit Bytyqi', position: 'Delivery driver', gross: 620 },
      { fullName: 'Vesa Gashi', position: 'Administrative assistant', gross: 540 },
    ];
    for (const employee of employees) {
      await this.payroll.createEmployee(principal, {
        fullName: employee.fullName,
        position: employee.position,
        department: 'Operations',
        startDate: `${new Date().getUTCFullYear() - 2}-03-01`,
        grossSalary: employee.gross,
        personalId: `100${Math.floor(1000000 + this.rng() * 8000000)}`,
        bankAccount: `XK05121201234567${Math.floor(1000 + this.rng() * 8000)}`,
      });
    }
  }

  private async seedPersonalIncome(tenantId: string): Promise<void> {
    const year = new Date().getUTCFullYear();
    await this.db.query(
      `insert into income_sources (tenant_id, category, payer, description, year, gross_amount, withheld_tax, contributions_paid)
       values
        ($1,'EMPLOYMENT','Kosova Digital L.L.C','Monthly salary, employer withholding applied',$2,18000,1104,900),
        ($1,'RENT','Private tenant — Rr. UÇK 12','Residential lease, 12 months',$2,6000,600,0),
        ($1,'SELF_EMPLOYMENT','Freelance design clients','Occasional consulting income',$2,4200,0,210)`,
      [tenantId, year],
    );
    await this.db.query(
      `insert into deduction_claims (tenant_id, year, category, amount, status, note)
       values ($1,$2,'EDUCATION',800,'ACCEPTED','Professional certification, evidence attached')`,
      [tenantId, year],
    );
  }

  /** Additional taxpayers so institutional aggregates have substance. */
  private async seedAdditionalTaxpayers(municipalityIds: Record<string, string>, _rulePackId: string): Promise<void> {
    const year = new Date().getUTCFullYear();
    const extra = [
      { name: 'Vellezërit Berisha SH.P.K.', municipality: 'PR', vat: 4200 },
      { name: 'Trekos Retail L.L.C', municipality: 'PR', vat: 6100 },
      { name: 'Ardhmëria Construction', municipality: 'PZ', vat: 9800 },
      { name: 'Gjakova Textiles SH.P.K.', municipality: 'GJ', vat: 3400 },
      { name: 'Mitrovica Logistics', municipality: 'MI', vat: 5200 },
      { name: 'Ferizaj Agro L.L.C', municipality: 'FE', vat: 2600 },
      { name: 'Gjilan Hospitality Group', municipality: 'GL', vat: 7300 },
    ];

    for (const [index, entity] of extra.entries()) {
      const tenant = await this.db.one<{ id: string }>(
        `insert into tenants (type, legal_name, display_name, vat_registered, municipality_id, small_taxpayer)
         values ('BUSINESS',$1,$1,true,$2,$3) returning id`,
        [entity.name, municipalityIds[entity.municipality], entity.vat <= 5000],
      );

      for (const monthOffset of [-2, -1, 0]) {
        const start = monthStart(monthOffset);
        const end = monthEnd(monthOffset);
        const amount = round2(entity.vat * (0.15 + this.rng() * 0.1));
        const dueDate = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 20));
        const obligation = await this.db.one<{ id: string }>(
          `insert into obligations (tenant_id, tax_type, authority, municipality_id, period_start, period_end, amount, due_date, status, source_type, reference)
           values ($1,'VAT','TAX_ADMINISTRATION',$2,$3,$4,$5,$6,'OPEN','SEED',$7) returning id`,
          [tenant!.id, municipalityIds[entity.municipality], iso(start), iso(end), amount, iso(dueDate), `VAT/${iso(start).slice(0, 7)}`],
        );
        if (monthOffset < 0 && index % 2 === 0) {
          const payment = await this.db.one<{ id: string }>(
            `insert into payments (tenant_id, paid_on, amount, method, provider, status, reference)
             values ($1,$2,$3,'BANK_TRANSFER','seed','MATCHED','SEED-PAY') returning id`,
            [tenant!.id, iso(monthEnd(monthOffset)), amount],
          );
          await this.db.query(
            `insert into payment_matches (payment_id, obligation_id, allocated_amount, match_type, confidence)
             values ($1,$2,$3,'AUTO',0.95)`,
            [payment!.id, obligation!.id, amount],
          );
          await this.obligations.refreshStatuses(tenant!.id);
        }
      }

      // A property with a municipal bill for the institutional property report.
      const property = await this.db.one<{ id: string }>(
        `insert into properties (tenant_id, municipality_id, label, address, category, zone, area_m2, valuation_base, valuation_year, valuation_source)
         values ($1,$2,$3,$4,'COMMERCIAL','A',$5,$6,$7,'Municipal valuation notice') returning id`,
        [
          tenant!.id,
          municipalityIds[entity.municipality],
          `Premises — ${entity.name}`,
          'Prishtinë',
          120 + index * 10,
          entity.vat * 18,
          year - 1,
        ],
      );
      const assessed = round2(entity.vat * 18 * 0.002);
      await this.db.query(
        `insert into property_tax_bills (tenant_id, property_id, municipality_id, year, installment, assessed_amount, computed_amount, variance, due_date, status)
         values ($1,$2,$3,$4,1,$5,$5,0,$6,$7)`,
        [tenant!.id, property!.id, municipalityIds[entity.municipality], year, assessed, `${year}-06-30`, index % 3 === 0 ? 'PAID' : 'OPEN'],
      );
    }
  }
}
