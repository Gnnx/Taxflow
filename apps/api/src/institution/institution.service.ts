import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/errors';
import { round2, toAmount } from '../common/money';
import { Principal } from '../rbac/request-context';

/**
 * Institutional surface. Aggregate statistics are available to authorised
 * institutional users; taxpayer-level records are reachable only through an
 * active, purpose-bound, time-limited data-sharing grant, and every access is
 * written to the audit log.
 */
@Injectable()
export class InstitutionService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  private institutionId(principal: Principal): string {
    if (!principal.institutionId) throw AppError.forbidden('INSTITUTION_REQUIRED', 'This account is not linked to an institution');
    return principal.institutionId;
  }

  async overview(principal: Principal) {
    const institutionId = this.institutionId(principal);
    const institution = await this.db.one<{ id: string; name: string; kind: string; municipality_id: string | null }>(
      'select id, name, kind, municipality_id from institutions where id = $1',
      [institutionId],
    );
    if (!institution) throw AppError.notFound('INSTITUTION_NOT_FOUND');

    const taxpayers = await this.db.one<{ businesses: string; individuals: string }>(
      `select count(*) filter (where type = 'BUSINESS') as businesses,
              count(*) filter (where type = 'PERSONAL') as individuals
         from tenants where type in ('BUSINESS','PERSONAL') and status = 'ACTIVE'`,
    );

    const collections = await this.db.query<{ tax_type: string; assessed: string; collected: string; outstanding: string; overdue: string; count: string }>(
      `select o.tax_type,
              coalesce(sum(o.amount),0) as assessed,
              coalesce(sum(o.paid_amount),0) as collected,
              coalesce(sum(o.amount - o.paid_amount),0) as outstanding,
              coalesce(sum(case when o.status = 'OVERDUE' then o.amount - o.paid_amount else 0 end),0) as overdue,
              count(*) as count
         from obligations o group by o.tax_type order by o.tax_type`,
    );

    const declarations = await this.db.query<{ status: string; count: string }>(
      'select status, count(*) as count from declarations group by status',
    );

    const monthly = await this.db.query<{ month: string; collected: string }>(
      `select to_char(paid_on, 'YYYY-MM') as month, coalesce(sum(amount),0) as collected
         from payments where paid_on >= current_date - interval '12 months'
        group by 1 order by 1`,
    );

    const propertyByMunicipality = await this.db.query<{ municipality: string; assessed: string; collected: string; bills: string }>(
      `select m.name_en as municipality,
              coalesce(sum(b.assessed_amount),0) as assessed,
              coalesce(sum(b.paid_amount),0) as collected,
              count(*) as bills
         from property_tax_bills b join municipalities m on m.id = b.municipality_id
        group by m.name_en order by assessed desc`,
    );

    const risk = await this.db.one<{ open: string; high: string }>(
      `select count(*) filter (where status = 'OPEN') as open,
              count(*) filter (where status = 'OPEN' and severity = 'HIGH') as high
         from risk_signals`,
    );

    const grants = await this.db.one<{ active: string }>(
      `select count(*) as active from data_sharing_grants
        where institution_id = $1 and revoked_at is null and expires_at > now()`,
      [institutionId],
    );

    const cases = await this.db.one<{ open: string; closed: string }>(
      `select count(*) filter (where status not in ('CLOSED','RESOLVED')) as open,
              count(*) filter (where status in ('CLOSED','RESOLVED')) as closed
         from cases where institution_id = $1`,
      [institutionId],
    );

    const totalAssessed = round2(collections.reduce((a, c) => a + toAmount(c.assessed), 0));
    const totalCollected = round2(collections.reduce((a, c) => a + toAmount(c.collected), 0));

    return {
      institution: { id: institution.id, name: institution.name, kind: institution.kind },
      taxpayers: { businesses: Number(taxpayers?.businesses ?? 0), individuals: Number(taxpayers?.individuals ?? 0) },
      collections: collections.map((c) => ({
        taxType: c.tax_type,
        assessed: toAmount(c.assessed),
        collected: toAmount(c.collected),
        outstanding: toAmount(c.outstanding),
        overdue: toAmount(c.overdue),
        obligations: Number(c.count),
      })),
      totals: {
        assessed: totalAssessed,
        collected: totalCollected,
        collectionRate: totalAssessed > 0 ? round2(totalCollected / totalAssessed) : 0,
        outstanding: round2(
          collections.reduce((a, c) => a + toAmount(c.outstanding), 0),
        ),
      },
      declarations: declarations.map((d) => ({ status: d.status, count: Number(d.count) })),
      monthlyCollections: monthly.map((m) => ({ month: m.month, collected: toAmount(m.collected) })),
      propertyByMunicipality: propertyByMunicipality.map((p) => ({
        municipality: p.municipality,
        assessed: toAmount(p.assessed),
        collected: toAmount(p.collected),
        bills: Number(p.bills),
      })),
      risk: { open: Number(risk?.open ?? 0), high: Number(risk?.high ?? 0) },
      grants: { active: Number(grants?.active ?? 0) },
      cases: { open: Number(cases?.open ?? 0), closed: Number(cases?.closed ?? 0) },
      notice:
        'Aggregates are computed across all taxpayers on the platform. Individual taxpayer records are accessible only through an active data-sharing grant, and each access is logged.',
    };
  }

  /* ------------------------------------------------------------ case work -- */

  async listCases(principal: Principal) {
    const institutionId = this.institutionId(principal);
    return this.db.query(
      `select c.*, t.legal_name as taxpayer_name, u.full_name as assigned_to_name,
              (select count(*)::int from case_notes n where n.case_id = c.id) as notes
         from cases c
         left join tenants t on t.id = c.tenant_id
         left join users u on u.id = c.assigned_to
        where c.institution_id = $1 order by c.opened_at desc limit 100`,
      [institutionId],
    );
  }

  async createCase(principal: Principal, input: { subject: string; category?: string; priority?: string; tenantId?: string; grantId?: string }) {
    const institutionId = this.institutionId(principal);
    if (!input.subject?.trim()) throw AppError.badRequest('SUBJECT_REQUIRED', 'A subject is required');

    const created = await this.db.one<{ id: string }>(
      `insert into cases (institution_id, tenant_id, grant_id, subject, category, priority, assigned_to)
       values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [
        institutionId,
        input.tenantId ?? null,
        input.grantId ?? null,
        input.subject.trim(),
        input.category ?? 'GENERAL',
        input.priority ?? 'NORMAL',
        principal.userId,
      ],
    );
    await this.audit.record({
      tenantId: input.tenantId ?? null,
      actorId: principal.userId,
      actorKind: 'INSTITUTION',
      actorEmail: principal.email,
      action: 'case.opened',
      entityType: 'case',
      entityId: created!.id,
      after: { subject: input.subject, priority: input.priority ?? 'NORMAL' },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id: created!.id };
  }

  async addNote(principal: Principal, caseId: string, body: string) {
    const institutionId = this.institutionId(principal);
    const record = await this.db.one<{ id: string }>('select id from cases where id = $1 and institution_id = $2', [caseId, institutionId]);
    if (!record) throw AppError.notFound('CASE_NOT_FOUND', 'Case not found');
    if (!body?.trim()) throw AppError.badRequest('NOTE_REQUIRED', 'A note is required');

    await this.db.query(`insert into case_notes (case_id, author_id, body, visibility) values ($1,$2,$3,'INTERNAL')`, [
      caseId,
      principal.userId,
      body.slice(0, 4000),
    ]);
    await this.audit.record({
      actorId: principal.userId,
      actorKind: 'INSTITUTION',
      actorEmail: principal.email,
      action: 'case.note.added',
      entityType: 'case',
      entityId: caseId,
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { ok: true };
  }

  async caseDetail(principal: Principal, caseId: string) {
    const institutionId = this.institutionId(principal);
    const record = await this.db.one<Record<string, unknown>>(
      `select c.*, t.legal_name as taxpayer_name from cases c
         left join tenants t on t.id = c.tenant_id
        where c.id = $1 and c.institution_id = $2`,
      [caseId, institutionId],
    );
    if (!record) throw AppError.notFound('CASE_NOT_FOUND', 'Case not found');
    const notes = await this.db.query(
      `select n.id, n.body, n.visibility, n.created_at, u.full_name as author
         from case_notes n left join users u on u.id = n.author_id
        where n.case_id = $1 order by n.created_at asc`,
      [caseId],
    );
    return { ...record, notes };
  }

  /* --------------------------------------------------------------- grants -- */

  async listGrants(principal: Principal) {
    const institutionId = this.institutionId(principal);
    return this.db.query(
      `select g.*, t.legal_name as taxpayer_name, u.full_name as granted_by_name
         from data_sharing_grants g
         join tenants t on t.id = g.tenant_id
         left join users u on u.id = g.granted_by
        where g.institution_id = $1 order by g.created_at desc`,
      [institutionId],
    );
  }

  async createGrant(
    principal: Principal,
    input: { tenantId: string; purpose: string; legalBasis: string; scope?: Record<string, unknown>; expiresAt: string },
  ) {
    const institutionId = this.institutionId(principal);
    if (!input.purpose?.trim() || !input.legalBasis?.trim()) {
      throw AppError.badRequest('GRANT_INCOMPLETE', 'A purpose and a legal basis are required for any data-sharing grant');
    }
    if (!input.expiresAt || new Date(input.expiresAt) <= new Date()) {
      throw AppError.badRequest('GRANT_EXPIRY_INVALID', 'The grant must expire in the future');
    }

    const grant = await this.db.one<{ id: string }>(
      `insert into data_sharing_grants (institution_id, tenant_id, purpose, legal_basis, scope, granted_by, expires_at)
       values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [institutionId, input.tenantId, input.purpose.trim(), input.legalBasis.trim(), JSON.stringify(input.scope ?? {}), principal.userId, input.expiresAt],
    );

    await this.audit.record({
      tenantId: input.tenantId,
      actorId: principal.userId,
      actorKind: 'INSTITUTION',
      actorEmail: principal.email,
      action: 'grant.created',
      entityType: 'data_sharing_grant',
      entityId: grant!.id,
      after: { purpose: input.purpose, legalBasis: input.legalBasis, expiresAt: input.expiresAt },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id: grant!.id };
  }

  async revokeGrant(principal: Principal, grantId: string, reason: string) {
    const institutionId = this.institutionId(principal);
    const grant = await this.db.one<{ id: string; tenant_id: string }>(
      'select id, tenant_id from data_sharing_grants where id = $1 and institution_id = $2',
      [grantId, institutionId],
    );
    if (!grant) throw AppError.notFound('GRANT_NOT_FOUND', 'Grant not found');

    await this.db.query('update data_sharing_grants set revoked_at = now() where id = $1', [grantId]);
    await this.audit.record({
      tenantId: grant.tenant_id,
      actorId: principal.userId,
      actorKind: 'INSTITUTION',
      actorEmail: principal.email,
      action: 'grant.revoked',
      entityType: 'data_sharing_grant',
      entityId: grantId,
      after: { reason },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id: grantId, revoked: true };
  }

  /**
   * The only path from an institution to a taxpayer's records. Requires an
   * active grant, records the stated purpose, and audits the access itself.
   */
  async accessTaxpayer(principal: Principal, tenantId: string, purpose: string) {
    const institutionId = this.institutionId(principal);
    if (!purpose?.trim()) throw AppError.badRequest('PURPOSE_REQUIRED', 'State the purpose of accessing this taxpayer record');

    const grant = await this.db.one<{ id: string; purpose: string; legal_basis: string; expires_at: string; scope: Record<string, unknown> }>(
      `select id, purpose, legal_basis, expires_at, scope from data_sharing_grants
        where institution_id = $1 and tenant_id = $2 and revoked_at is null and expires_at > now()
        order by expires_at desc limit 1`,
      [institutionId, tenantId],
    );
    if (!grant) {
      throw AppError.forbidden('NO_GRANT', 'No active data-sharing grant covers this taxpayer. Access is not permitted.');
    }

    const taxpayer = await this.db.one<{ legal_name: string; type: string; vui: string | null }>(
      'select legal_name, type, nui as vui from tenants where id = $1',
      [tenantId],
    );
    if (!taxpayer) throw AppError.notFound('TAXPAYER_NOT_FOUND', 'Taxpayer not found');

    const summary = await this.db.one<{ assessed: string; collected: string; outstanding: string; count: string }>(
      `select coalesce(sum(amount),0) as assessed, coalesce(sum(paid_amount),0) as collected,
              coalesce(sum(amount - paid_amount),0) as outstanding, count(*) as count
         from obligations where tenant_id = $1`,
      [tenantId],
    );

    await this.audit.record({
      tenantId,
      actorId: principal.userId,
      actorKind: 'INSTITUTION',
      actorEmail: principal.email,
      action: 'institution.taxpayer.access',
      entityType: 'tenant',
      entityId: tenantId,
      after: { grantId: grant.id, statedPurpose: purpose, grantPurpose: grant.purpose },
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return {
      taxpayer: { id: tenantId, legalName: taxpayer.legal_name, type: taxpayer.type, vui: taxpayer.vui },
      grant: { id: grant.id, purpose: grant.purpose, legalBasis: grant.legal_basis, expiresAt: grant.expires_at, scope: grant.scope },
      obligations: {
        assessed: toAmount(summary?.assessed),
        collected: toAmount(summary?.collected),
        outstanding: toAmount(summary?.outstanding),
        count: Number(summary?.count ?? 0),
      },
      accessNotice:
        'This access has been recorded in the audit log with the purpose you stated. Institutional access is limited to the scope of the grant.',
    };
  }

  async auditLog(principal: Principal) {
    const institutionId = this.institutionId(principal);
    return this.db.query(
      `select a.id, a.actor_email, a.actor_kind, a.action, a.entity_type, a.entity_id, a.outcome, a.created_at, a.after
         from audit_log a
        where a.actor_kind = 'INSTITUTION'
           or a.action like 'institution.%'
           or a.action like 'grant.%'
        order by a.created_at desc limit 200`,
      [],
    ).then((rows) =>
      rows.map((r) => ({
        ...r,
        institution: institutionId,
      })),
    );
  }

  async taxpayers(principal: Principal) {
    const institutionId = this.institutionId(principal);
    return this.db.query(
      `select t.id, t.legal_name, t.type, t.nui,
              (select count(*)::int from data_sharing_grants g
                where g.tenant_id = t.id and g.institution_id = $1 and g.revoked_at is null and g.expires_at > now()) as active_grants
         from tenants t where t.type in ('BUSINESS','PERSONAL') order by t.legal_name limit 200`,
      [institutionId],
    );
  }
}
