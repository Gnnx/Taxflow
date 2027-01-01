import { Inject, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { CONFIG, ConfigService } from '../config/config.service';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/errors';
import { Principal } from '../rbac/request-context';
import { assertPasswordPolicy } from '../common/password';
import { StorageService } from '../storage/storage.service';

/** Tenant types a platform administrator may create from the UI. */
export const MANAGEABLE_TYPES = ['BUSINESS', 'ACCOUNTING_FIRM', 'PERSONAL'] as const;
export type ManageableType = (typeof MANAGEABLE_TYPES)[number];

const TENANT_STATUSES = ['ACTIVE', 'SUSPENDED', 'CLOSED'] as const;

/** Roles that may own a newly created organisation. */
const OWNER_ROLE: Record<ManageableType, string> = {
  BUSINESS: 'BUSINESS_OWNER',
  ACCOUNTING_FIRM: 'ACCOUNTANT_SENIOR',
  PERSONAL: 'CITIZEN',
};

export interface CreateOrganisationInput {
  legalName: string;
  displayName?: string;
  type: string;
  nui?: string;
  vatNumber?: string;
  vatRegistered?: boolean;
  industry?: string;
  municipalityId?: string;
  owner: { fullName: string; email: string; password?: string; locale?: 'sq' | 'en' };
  meta?: { ip?: string; userAgent?: string; requestId?: string };
}

export interface OrganisationRow {
  id: string;
  type: string;
  legal_name: string;
  display_name: string | null;
  nui: string | null;
  vat_number: string | null;
  vat_registered: boolean;
  industry: string | null;
  municipality_id?: string | null;
  status: string;
  created_at: string;
}

/**
 * Platform administration: the one place where an account operates *above*
 * tenants instead of inside one. Only roles holding `platform:admin` reach it,
 * and every write is written to the audit chain together with the acting
 * administrator, so a support action is never anonymous.
 */
@Injectable()
export class PlatformService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: ConfigService,
    private readonly storage: StorageService,
  ) {}

  // ------------------------------------------------------------------ read
  async overview() {
    const row = await this.db.one<Record<string, string>>(
      `select
         (select count(*) from tenants where type <> 'INSTITUTION')                                as organisations,
         (select count(*) from tenants where type <> 'INSTITUTION' and status = 'ACTIVE')          as active_organisations,
         (select count(*) from tenants where type <> 'INSTITUTION' and status = 'SUSPENDED')       as suspended_organisations,
         (select count(*) from tenants where type <> 'INSTITUTION' and created_at > now() - interval '30 days') as new_organisations,
         (select count(*) from users where status = 'ACTIVE')                                      as users,
         (select count(*) from documents)                                                          as documents,
         (select coalesce(sum(amount - paid_amount), 0) from obligations
           where status in ('OPEN','PARTIAL','OVERDUE'))                                           as outstanding,
         (select coalesce(sum(amount - paid_amount), 0) from obligations
           where status in ('OPEN','PARTIAL','OVERDUE') and due_date < current_date)               as overdue`,
      [],
    );

    const byType = await this.db.query<{ type: string; count: string }>(
      `select type, count(*) as count from tenants where type <> 'INSTITUTION' group by type order by count desc`,
      [],
    );

    const number = (value: string | undefined) => Number(value ?? 0);
    return {
      organisations: number(row?.organisations),
      activeOrganisations: number(row?.active_organisations),
      suspendedOrganisations: number(row?.suspended_organisations),
      newOrganisations: number(row?.new_organisations),
      users: number(row?.users),
      documents: number(row?.documents),
      outstanding: number(row?.outstanding),
      overdue: number(row?.overdue),
      byType: byType.map((entry) => ({ type: entry.type, count: Number(entry.count) })),
    };
  }

  async list(input: { query?: string; status?: string; type?: string; limit?: number }) {
    const query = input.query?.trim() || null;
    const status = TENANT_STATUSES.includes(input.status as (typeof TENANT_STATUSES)[number]) ? input.status : null;
    const type = MANAGEABLE_TYPES.includes(input.type as ManageableType) ? input.type : null;
    const limit = Math.min(Math.max(Number(input.limit ?? 100), 1), 500);

    const rows = await this.db.query<Record<string, unknown>>(
      `select t.id, t.type, t.legal_name, t.display_name, t.nui, t.vat_number, t.vat_registered, t.industry,
              t.status, t.created_at, t.municipality_id,
              coalesce(m.name_sq, m.name_en) as municipality_name,
              (select count(*) from memberships mm where mm.tenant_id = t.id and mm.status = 'ACTIVE') as members,
              owner.email      as owner_email,
              owner.full_name  as owner_name,
              coalesce(docs.total, 0)  as documents,
              coalesce(bal.outstanding, 0) as outstanding
         from tenants t
         left join municipalities m on m.id = t.municipality_id
         left join lateral (
           select u.email, u.full_name
             from memberships mm join users u on u.id = mm.user_id
            where mm.tenant_id = t.id and mm.status = 'ACTIVE'
            order by case mm.role when 'BUSINESS_OWNER' then 0 when 'CITIZEN' then 1 when 'ACCOUNTANT_SENIOR' then 2 else 3 end,
                     mm.created_at
            limit 1
         ) owner on true
         left join lateral (
           select count(*) as total from documents d where d.tenant_id = t.id
         ) docs on true
         left join lateral (
           select sum(o.amount - o.paid_amount) as outstanding
             from obligations o
            where o.tenant_id = t.id and o.status in ('OPEN','PARTIAL','OVERDUE')
         ) bal on true
        where t.type <> 'INSTITUTION'
          and ($1::text is null or t.legal_name ilike '%' || $1 || '%'
               or coalesce(t.display_name, '') ilike '%' || $1 || '%'
               or coalesce(t.nui, '') ilike '%' || $1 || '%'
               or exists (select 1 from memberships mm join users u on u.id = mm.user_id
                           where mm.tenant_id = t.id and u.email ilike '%' || $1 || '%'))
          and ($2::text is null or t.status = $2)
          and ($3::text is null or t.type = $3)
        order by t.created_at desc
        limit $4`,
      [query, status, type, limit],
    );

    return {
      items: rows.map((row) => ({
        ...row,
        members: Number(row.members ?? 0),
        documents: Number(row.documents ?? 0),
        outstanding: Number(row.outstanding ?? 0),
      })),
      total: rows.length,
    };
  }

  /**
   * Recent organisation lifecycle events across every tenant. Shows the acting
   * administrator their own trail without exposing any client's business data:
   * only `organisation.*` entries are ever selected.
   */
  async activity(limit = 20) {
    const items = await this.db.query<{
      id: string;
      action: string;
      actor_email: string | null;
      entity_id: string | null;
      created_at: string;
      tenant_name: string | null;
      after: Record<string, unknown> | null;
    }>(
      `select a.id, a.action, a.actor_email, a.entity_id, a.created_at, a.after,
              coalesce(t.display_name, t.legal_name,
                       a.after ->> 'legalName', a.before ->> 'legalName') as tenant_name
         from audit_log a left join tenants t on t.id = coalesce(a.entity_id, a.tenant_id)
        where a.action like 'organisation.%'
        order by a.created_at desc, a.id desc
        limit $1`,
      [Math.min(Math.max(limit, 1), 100)],
    );
    return { items };
  }

  async detail(id: string) {
    const tenant = await this.db.one<OrganisationRow>(
      `select id, type, legal_name, display_name, nui, vat_number, vat_registered, industry, municipality_id,
              status, created_at
         from tenants where id = $1 and type <> 'INSTITUTION'`,
      [id],
    );
    if (!tenant) throw AppError.notFound('TENANT_NOT_FOUND', 'Organisation not found');
    const members = await this.db.query<Record<string, unknown>>(
      `select mm.id, mm.role, mm.status, mm.created_at, u.full_name, u.email, u.last_login_at, u.mfa_enabled
         from memberships mm join users u on u.id = mm.user_id
        where mm.tenant_id = $1 order by mm.created_at`,
      [id],
    );
    return { tenant, members };
  }

  // ----------------------------------------------------------------- write
  async create(input: CreateOrganisationInput, principal: Principal) {
    const legalName = input.legalName?.trim();
    const type = input.type as ManageableType;

    if (!legalName || legalName.length < 2) {
      throw AppError.badRequest('LEGAL_NAME_REQUIRED', 'Enter the registered name of the organisation');
    }
    if (legalName.length > 160) {
      throw AppError.badRequest('LEGAL_NAME_TOO_LONG', 'The name is longer than 160 characters');
    }
    if (!MANAGEABLE_TYPES.includes(type)) {
      throw AppError.badRequest(
        'TENANT_TYPE_INVALID',
        'Choose BUSINESS, ACCOUNTING_FIRM or PERSONAL — institution tenants are provisioned separately',
      );
    }

    const nui = input.nui?.trim() || null;
    if (nui && !/^\d{9}$/.test(nui)) {
      throw AppError.badRequest('NUI_INVALID', 'A Kosovo business number (NUI) is 9 digits');
    }
    const vatNumber = input.vatNumber?.trim() || null;
    if (vatNumber && !/^K\d{9}$/.test(vatNumber)) {
      throw AppError.badRequest('VAT_NUMBER_INVALID', 'A VAT number looks like K811234567');
    }
    if (vatNumber && !input.vatRegistered) {
      throw AppError.badRequest('VAT_FLAG_REQUIRED', 'A VAT number was given, so mark the organisation as VAT registered');
    }

    const email = input.owner?.email?.trim().toLowerCase();
    const ownerName = input.owner?.fullName?.trim();
    if (!ownerName || ownerName.length < 2) {
      throw AppError.badRequest('OWNER_NAME_REQUIRED', 'Enter the name of the person who will own this account');
    }
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw AppError.badRequest('EMAIL_INVALID', 'Enter a valid email address for the owner');
    }

    if (input.municipalityId) {
      const municipality = await this.db.one<{ id: string }>('select id from municipalities where id = $1', [
        input.municipalityId,
      ]);
      if (!municipality) throw AppError.badRequest('MUNICIPALITY_UNKNOWN', 'Unknown municipality');
    }
    if (nui) {
      const duplicate = await this.db.one<{ id: string; legal_name: string }>(
        `select id, legal_name from tenants where nui = $1 and type <> 'INSTITUTION'`,
        [nui],
      );
      if (duplicate) {
        throw AppError.conflict(
          'NUI_TAKEN',
          `Business number ${nui} is already registered to ${duplicate.legal_name}`,
        );
      }
    }

    const existingUser = await this.db.one<{ id: string; full_name: string; status: string }>(
      'select id, full_name, status from users where lower(email) = $1',
      [email],
    );

    // An account that already exists is linked to the new organisation instead of
    // being recreated — one person can own several corporates. The exception is a
    // tombstone: deleting an organisation disables the accounts that lost their
    // last one, so the same person (or the same email) starting again revives it
    // with a fresh password rather than being locked out of their own address.
    const revived = existingUser?.status === 'DELETED' ? existingUser : null;
    const linked = existingUser && !revived ? existingUser : null;
    const supplied = input.owner.password?.trim();
    const password = linked ? null : supplied || temporaryPassword();
    const generated = !linked && !supplied;
    if (!linked) assertPasswordPolicy(password!);
    const passwordHash = password ? await bcrypt.hash(password, this.config.values.security.bcryptRounds) : null;

    const role = OWNER_ROLE[type];

    const result = await this.db.tx(async () => {
      const tenant = await this.db.one<OrganisationRow>(
        `insert into tenants (type, legal_name, display_name, nui, vat_number, vat_registered, industry, municipality_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8)
         returning id, type, legal_name, display_name, nui, vat_number, vat_registered, industry, status, created_at`,
        [
          type,
          legalName,
          input.displayName?.trim() || legalName,
          nui,
          vatNumber,
          Boolean(input.vatRegistered),
          input.industry?.trim() || null,
          input.municipalityId ?? null,
        ],
      );

      const user =
        linked ??
        (revived
          ? (await this.db.one<{ id: string }>(
              `update users
                  set password_hash = $2, full_name = $3, locale = $4, status = 'ACTIVE',
                      must_change_password = true, failed_login_count = 0, locked_until = null,
                      updated_at = now()
                where id = $1 returning id`,
              [revived.id, passwordHash, ownerName, input.owner.locale === 'en' ? 'en' : 'sq'],
            ))!
          : (await this.db.one<{ id: string }>(
              // The password is handed over by whoever registered the corporate,
              // so it is a temporary credential: the owner has to replace it at
              // the first sign-in before the API answers anything else.
              `insert into users (email, password_hash, full_name, locale, must_change_password)
               values ($1,$2,$3,$4,true) returning id`,
              [email, passwordHash, ownerName, input.owner.locale === 'en' ? 'en' : 'sq'],
            ))!);

      await this.db.query('insert into memberships (user_id, tenant_id, role) values ($1,$2,$3)', [
        user.id,
        tenant!.id,
        role,
      ]);
      await this.db.query(
        `insert into settings (tenant_id, key, value) values ($1, 'notifications', $2)
         on conflict (tenant_id, key) do nothing`,
        [tenant!.id, JSON.stringify({ email: true, deadlines: true, risk: true })],
      );
      await this.db.query(
        `insert into notifications (tenant_id, user_id, kind, title, body, title_sq, body_sq)
         values ($1, $2, 'INFO', $3, $4, $5, $6)`,
        [
          tenant!.id,
          user.id,
          'Organisation created',
          `${legalName} is ready. Open Getting started to see how uploads, review, tax and filings fit together.`,
          'Organizata u krijua',
          `${legalName} është gati. Hap Udhëzuesin për të parë si lidhen ngarkimet, shqyrtimi, taksat dhe deklaratat.`,
        ],
      );

      await this.audit.record({
        tenantId: tenant!.id,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'organisation.created',
        entityType: 'tenant',
        entityId: tenant!.id,
        after: {
          legalName,
          type,
          nui,
          ownerEmail: email,
          ownerRole: role,
          linkedExistingUser: Boolean(linked),
          revivedAccount: Boolean(revived),
        },
        ...input.meta,
      });

      return tenant!;
    });

    return {
      tenant: result,
      owner: {
        email,
        fullName: linked?.full_name ?? ownerName,
        role,
        linkedExistingAccount: Boolean(linked),
        revivedAccount: Boolean(revived),
        // A linked account keeps its own password; a new (or revived) one gets a
        // temporary credential the owner must replace at first sign-in.
        mustChangePassword: !linked,
        // Only a password the platform generated is echoed back, exactly once,
        // so the administrator can hand it over. A password the administrator
        // typed stays secret, and either way only the hash is stored.
        temporaryPassword: generated ? (password ?? undefined) : undefined,
      },
      signInUrl: '/login',
    };
  }

  /**
   * Correct an organisation's details.
   *
   * A corporate is registered once, from a form somebody typed by hand, and a
   * wrong business number, a misspelled registered name or the wrong municipality
   * then travels into every document, computation and declaration that
   * organisation produces. The administrator can put those fields right here.
   *
   * What does not change: the kind of organisation (a business never becomes an
   * institution) and the history. Every value that moves is written to the audit
   * chain with the value it had before, so a correction is as visible as the
   * original entry. A patch that matches what is already stored writes nothing.
   */
  async update(id: string, patch: Record<string, unknown>, principal: Principal): Promise<{ tenant: OrganisationRow; changed: boolean }> {
    const before = await this.db.one<OrganisationRow>(
      `select id, type, legal_name, display_name, nui, vat_number, vat_registered, industry, municipality_id,
              status, created_at
         from tenants where id = $1 and type <> 'INSTITUTION'`,
      [id],
    );
    if (!before) throw AppError.notFound('TENANT_NOT_FOUND', 'Organisation not found');

    const next: Record<string, unknown> = {};

    if (patch.status !== undefined) {
      const status = String(patch.status);
      if (!TENANT_STATUSES.includes(status as (typeof TENANT_STATUSES)[number])) {
        throw AppError.badRequest('STATUS_INVALID', 'Status must be ACTIVE, SUSPENDED or CLOSED');
      }
      next.status = status;
    }

    if (patch.legalName !== undefined) {
      const legalName = String(patch.legalName).trim();
      if (legalName.length < 2) throw AppError.badRequest('NAME_REQUIRED', 'Enter the registered name of the organisation');
      if (legalName.length > 200) throw AppError.badRequest('NAME_TOO_LONG', 'The registered name is too long');
      next.legal_name = legalName;
      // The display name follows the registered name unless somebody set it by hand.
      if (patch.displayName === undefined && (!before.display_name || before.display_name === before.legal_name)) {
        next.display_name = legalName;
      }
    }

    if (patch.displayName !== undefined) {
      // Empty clears it, and the organisation falls back to its registered name.
      const displayName = String(patch.displayName).trim();
      next.display_name = displayName || (next.legal_name as string | undefined) || before.legal_name;
    }

    if (patch.industry !== undefined) next.industry = String(patch.industry).trim() || null;

    if (patch.nui !== undefined) {
      const nui = String(patch.nui).trim() || null;
      if (nui && !/^\d{9}$/.test(nui)) throw AppError.badRequest('NUI_INVALID', 'A Kosovo business number (NUI) is 9 digits');
      if (nui) {
        const duplicate = await this.db.one<{ legal_name: string }>(
          `select legal_name from tenants where nui = $1 and id <> $2 and type <> 'INSTITUTION'`,
          [nui, id],
        );
        if (duplicate) {
          throw AppError.conflict('NUI_TAKEN', `Business number ${nui} is already registered to ${duplicate.legal_name}`);
        }
      }
      next.nui = nui;
    }

    if (patch.vatNumber !== undefined) {
      // Same shape the registration form enforces, stored in one casing so two
      // spellings of the same number cannot look like two organisations.
      const typed = String(patch.vatNumber).trim();
      const vatNumber = typed ? typed.toUpperCase() : null;
      if (vatNumber && !/^K\d{9}$/.test(vatNumber)) {
        throw AppError.badRequest('VAT_NUMBER_INVALID', 'A VAT number looks like K811234567');
      }
      const vatRegistered = next.vat_registered ?? before.vat_registered;
      if (vatNumber && !vatRegistered) {
        throw AppError.badRequest(
          'VAT_FLAG_REQUIRED',
          'A VAT number was given, so mark the organisation as VAT registered',
        );
      }
      next.vat_number = vatNumber;
    }

    if (patch.vatRegistered !== undefined) next.vat_registered = Boolean(patch.vatRegistered);

    if (patch.municipalityId !== undefined) {
      const municipalityId = String(patch.municipalityId).trim();
      if (!municipalityId) next.municipality_id = null;
      else {
        const municipality = await this.db.one<{ id: string }>('select id from municipalities where id = $1', [municipalityId]);
        if (!municipality) throw AppError.badRequest('MUNICIPALITY_UNKNOWN', 'Unknown municipality');
        next.municipality_id = municipalityId;
      }
    }

    const fields = Object.keys(next);
    if (!fields.length) throw AppError.badRequest('NOTHING_TO_UPDATE', 'No supported field was provided');

    const stored = before as unknown as Record<string, unknown>;
    const same = (field: string) => String(stored[field] ?? '') === String(next[field] ?? '');
    const changed = fields.filter((field) => !same(field));
    if (!changed.length) return { tenant: before, changed: false };

    const assignments = changed.map((field, index) => `${field} = $${index + 2}`).join(', ');
    const tenant = await this.db.one<OrganisationRow>(
      `update tenants set ${assignments} where id = $1
        returning id, type, legal_name, display_name, nui, vat_number, vat_registered, industry, municipality_id,
                  status, created_at`,
      [id, ...changed.map((field) => next[field])],
    );

    await this.audit.record({
      tenantId: id,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: changed.includes('status') ? 'organisation.status_changed' : 'organisation.updated',
      entityType: 'tenant',
      entityId: id,
      before: Object.fromEntries(changed.map((field) => [field, stored[field] ?? null])),
      after: Object.fromEntries(changed.map((field) => [field, next[field] ?? null])),
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return { tenant: tenant!, changed: true };
  }
  // ----------------------------------------------------------------- erase
  /**
   * What deleting this organisation would remove, computed before anything is
   * touched. The administrator sees the size of the action (documents, ledger
   * lines, tax snapshots) and which accounts will lose their last organisation,
   * and the UI can disable the button for an organisation that must not go.
   */
  async deletionPreview(id: string, principal: Principal) {
    const tenant = await this.db.one<OrganisationRow>(
      `select id, type, legal_name, display_name, nui, vat_number, vat_registered, industry, status, created_at
         from tenants where id = $1 and type <> 'INSTITUTION'`,
      [id],
    );
    if (!tenant) throw AppError.notFound('TENANT_NOT_FOUND', 'Organisation not found');

    const counts = await this.db.one<Record<string, string>>(
      `select
         (select count(*) from memberships where tenant_id = $1 and status = 'ACTIVE')          as members,
         (select count(*) from documents where tenant_id = $1)                                 as documents,
         (select coalesce(sum(size_bytes), 0) from documents where tenant_id = $1)             as document_bytes,
         (select count(*) from ledger_entries where tenant_id = $1)                            as ledger_entries,
         (select count(*) from tax_computations where tenant_id = $1)                          as computations,
         (select count(*) from declarations where tenant_id = $1)                              as declarations,
         (select count(*) from payroll_runs where tenant_id = $1)                              as payroll_runs,
         (select count(*) from employees where tenant_id = $1)                                 as employees,
         (select count(*) from properties where tenant_id = $1)                                as properties,
         (select count(*) from obligations where tenant_id = $1)                               as obligations,
         (select count(*) from payments where tenant_id = $1)                                  as payments,
         (select count(*) from risk_signals where tenant_id = $1)                              as risk_signals,
         (select count(*) from assistant_conversations where tenant_id = $1)                   as conversations,
         (select count(*) from engagements where firm_tenant_id = $1 or client_tenant_id = $1) as engagements,
         (select count(*) from invitations where tenant_id = $1)                               as invitations,
         (select count(*) from cases where tenant_id = $1)                                     as institution_cases,
         (select coalesce(sum(amount - paid_amount), 0) from obligations
           where tenant_id = $1 and status in ('OPEN','PARTIAL','OVERDUE'))                    as outstanding`,
      [id],
    );

    // Accounts that will be left with no organisation at all. They are disabled
    // rather than deleted: the row keeps the audit trail readable, and the same
    // person can be registered again later.
    const accounts = await this.db.query<{ id: string; email: string; full_name: string; role: string }>(
      `select u.id, u.email, u.full_name, mm.role
         from memberships mm join users u on u.id = mm.user_id
        where mm.tenant_id = $1
          and u.status = 'ACTIVE'
          and not exists (
            select 1 from memberships other
             where other.user_id = u.id and other.tenant_id <> $1 and other.status = 'ACTIVE'
          )
        order by mm.role, u.email`,
      [id],
    );

    const selfMembership = await this.db.one<{ id: string }>(
      `select id from memberships where tenant_id = $1 and user_id = $2 and status = 'ACTIVE'`,
      [id, principal.userId],
    );

    const number = (value: string | undefined | null) => Number(value ?? 0);
    return {
      tenant,
      requiresConfirmation: tenant.legal_name,
      canDelete: !selfMembership,
      blockers: selfMembership
        ? ['You are a member of this organisation, so you cannot delete it. Another platform administrator has to.']
        : [],
      counts: {
        members: number(counts?.members),
        documents: number(counts?.documents),
        documentBytes: number(counts?.document_bytes),
        ledgerEntries: number(counts?.ledger_entries),
        computations: number(counts?.computations),
        declarations: number(counts?.declarations),
        payrollRuns: number(counts?.payroll_runs),
        employees: number(counts?.employees),
        properties: number(counts?.properties),
        obligations: number(counts?.obligations),
        payments: number(counts?.payments),
        riskSignals: number(counts?.risk_signals),
        conversations: number(counts?.conversations),
        engagements: number(counts?.engagements),
        invitations: number(counts?.invitations),
        institutionCases: number(counts?.institution_cases),
      },
      outstanding: number(counts?.outstanding),
      accountsToDisable: accounts,
    };
  }

  /**
   * Delete an organisation completely: the corporate, its members, documents and
   * stored files, ledger, tax snapshots, declarations, payroll, property,
   * obligations, payments and notifications.
   *
   * Three things are deliberately kept, and the audit entry says so:
   *  - the audit chain itself (append-only, it is the record that this happened),
   *  - the acting administrator's identity, so the action is never anonymous,
   *  - accounts that belong to another organisation too, which stay usable.
   *
   * Accounts left with no organisation are disabled (status DELETED) and their
   * sessions are revoked, so nobody keeps a way in; registering the same email
   * again revives the account with a fresh password.
   */
  async purge(id: string, principal: Principal, input: { confirm?: string; reason?: string }) {
    const preview = await this.deletionPreview(id, principal);

    const confirmation = String(input.confirm ?? '').trim();
    if (confirmation.toLowerCase() !== preview.tenant.legal_name.trim().toLowerCase()) {
      throw AppError.badRequest(
        'CONFIRMATION_MISMATCH',
        `Type the name of the organisation exactly (${preview.tenant.legal_name}) to confirm the deletion`,
      );
    }
    if (!preview.canDelete) {
      throw AppError.conflict('CANNOT_DELETE_OWN_ORGANISATION', preview.blockers[0]);
    }

    const reason = String(input.reason ?? '').trim().slice(0, 500) || null;
    const accountIds = preview.accountsToDisable.map((account) => account.id);

    const removed = await this.db.tx(async () => {
      // Erasure happens in one SQL function so the append-only guard on
      // tax_computations is lifted for that statement's transaction only. It
      // removes the tenant and everything that cascades from it: memberships,
      // invitations, engagements, fiscal periods, documents and extractions,
      // ledger entries, computations, declarations, income sources, deductions,
      // properties and bills, employees and payroll, obligations, payments and
      // matches, risk, assistant conversations, data-sharing grants,
      // notifications, settings — plus the two tables that do not cascade,
      // institution cases and the replay cache.
      const purged = await this.db.scalar<number>('select taxflow_purge_tenant($1)', [id]);

      if (accountIds.length) {
        await this.db.query('delete from sessions where user_id = any($1::uuid[])', [accountIds]);
        await this.db.query(
          `update users
              set status = 'DELETED', failed_login_count = 0, locked_until = null, updated_at = now()
            where id = any($1::uuid[])`,
          [accountIds],
        );
      }

      await this.audit.record({
        tenantId: id,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'organisation.deleted',
        entityType: 'tenant',
        entityId: id,
        before: {
          legalName: preview.tenant.legal_name,
          displayName: preview.tenant.display_name,
          type: preview.tenant.type,
          nui: preview.tenant.nui,
          status: preview.tenant.status,
          createdAt: preview.tenant.created_at,
        },
        after: {
          reason,
          removed: preview.counts,
          disabledAccounts: preview.accountsToDisable.map((account) => account.email),
        },
        ip: principal.ip,
        userAgent: principal.userAgent,
        requestId: principal.requestId,
      });

      return Number(purged ?? 0);
    });

    // Stored files live outside the transaction. If this step fails after the
    // rows are gone the files are unreachable anyway, so the outcome is reported
    // instead of being hidden behind a success message.
    let storage: { removedFiles: number; removedBytes: number } | null = null;
    try {
      storage = await this.storage.purgeTenant(id);
    } catch {
      storage = null;
    }

    return {
      deleted: true,
      tenant: { id, legalName: preview.tenant.legal_name, displayName: preview.tenant.display_name },
      // false would mean the organisation was already gone when the call landed.
      organisationRemoved: removed > 0,
      removed: preview.counts,
      disabledAccounts: preview.accountsToDisable.map((account) => ({
        email: account.email,
        fullName: account.full_name,
      })),
      storage: {
        cleared: storage !== null,
        removedFiles: storage?.removedFiles ?? 0,
        removedBytes: storage?.removedBytes ?? 0,
      },
    };
  }
}

function temporaryPassword(): string {
  // Letters from an alphabet without look-alikes, plus digits, in fixed groups:
  // readable over the phone, never reused, and *always* satisfies the policy
  // (a random base64 slice sometimes contains no digit at all, which the policy
  // rejects — 13% of the time, in fact).
  const letters = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const pick = (alphabet: string, length: number) => {
    const bytes = randomBytes(length * 2);
    let out = '';
    for (let index = 0; out.length < length; index += 1) out += alphabet[bytes[index] % alphabet.length];
    return out;
  };
  return `Tf-${pick(letters, 4)}-${pick(digits, 4)}-${pick(letters, 4)}`;
}

