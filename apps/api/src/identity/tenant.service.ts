import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/errors';
import { Principal } from '../rbac/request-context';
import { ROLE_PERMISSIONS, Role } from '../rbac/permissions';

@Injectable()
export class TenantService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async profile(principal: Principal) {
    const tenant = await this.db.one<Record<string, unknown>>(
      `select id, type, legal_name, display_name, nui, vat_number, vat_registered, fiscal_number, industry,
              municipality_id, status, created_at
         from tenants where id = $1`,
      [principal.tenantId],
    );
    const settings = await this.db.query<{ key: string; value: unknown }>(
      'select key, value from settings where tenant_id = $1',
      [principal.tenantId],
    );
    return {
      tenant,
      settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
    };
  }

  async updateSettings(principal: Principal, key: string, value: unknown) {
    const allowed = ['notifications', 'retention', 'ai', 'branding', 'invoice_defaults'];
    if (!allowed.includes(key)) throw AppError.badRequest('SETTING_UNKNOWN', `Unknown setting ${key}`);

    await this.db.query(
      `insert into settings (tenant_id, key, value) values ($1,$2,$3)
       on conflict (tenant_id, key) do update set value = excluded.value, updated_at = now()`,
      [principal.tenantId, key, JSON.stringify(value)],
    );
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'settings.updated',
      entityType: 'setting',
      entityId: null,
      after: { key, value },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { key, value };
  }

  async members(principal: Principal) {
    const rows = await this.db.query<Record<string, unknown>>(
      `select m.id, m.role, m.status, m.created_at, u.id as user_id, u.full_name, u.email, u.mfa_enabled,
              u.last_login_at
         from memberships m join users u on u.id = m.user_id
        where m.tenant_id = $1 order by m.created_at`,
      [principal.tenantId],
    );
    return rows;
  }

  async invite(principal: Principal, input: { email: string; role: string }) {
    if (!ROLE_PERMISSIONS[input.role as Role]) throw AppError.badRequest('ROLE_INVALID', 'Unknown role');
    if (input.role === 'PLATFORM_ADMIN') throw AppError.forbidden('ROLE_FORBIDDEN', 'Platform administrator accounts are provisioned separately');

    const existingUser = await this.db.one<{ id: string }>('select id from users where lower(email) = lower($1)', [input.email]);
    if (existingUser) {
      const existingMembership = await this.db.one<{ id: string }>(
        'select id from memberships where user_id = $1 and tenant_id = $2',
        [existingUser.id, principal.tenantId],
      );
      if (existingMembership) throw AppError.conflict('ALREADY_MEMBER', 'This person is already a member of the organisation');
      await this.db.query('insert into memberships (user_id, tenant_id, role) values ($1,$2,$3)', [
        existingUser.id,
        principal.tenantId,
        input.role,
      ]);
      await this.audit.record({
        tenantId: principal.tenantId,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'member.added',
        entityType: 'membership',
        after: { email: input.email, role: input.role },
        ip: principal.ip,
        requestId: principal.requestId,
      });
      return { status: 'ADDED' };
    }

    const token = `inv_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    await this.db.query(
      `insert into invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
       values ($1,$2,$3,$4,$5,$6)`,
      [principal.tenantId, input.email.toLowerCase(), input.role, token, principal.userId, new Date(Date.now() + 7 * 864e5)],
    );
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'member.invited',
      entityType: 'invitation',
      after: { email: input.email, role: input.role },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { status: 'INVITED', note: 'In production this sends a signed invitation email; the token is not returned to the client.' };
  }

  async changeRole(principal: Principal, membershipId: string, role: string) {
    if (!ROLE_PERMISSIONS[role as Role]) throw AppError.badRequest('ROLE_INVALID', 'Unknown role');
    if (role === 'PLATFORM_ADMIN') throw AppError.forbidden('ROLE_FORBIDDEN', 'Platform administrator accounts are provisioned separately');

    const membership = await this.db.one<{ id: string; user_id: string; role: string }>(
      'select id, user_id, role from memberships where id = $1 and tenant_id = $2',
      [membershipId, principal.tenantId],
    );
    if (!membership) throw AppError.notFound('MEMBERSHIP_NOT_FOUND', 'Membership not found');
    if (membership.user_id === principal.userId) {
      throw AppError.forbidden('SELF_ROLE_CHANGE', 'You cannot change your own role');
    }

    await this.db.query('update memberships set role = $2 where id = $1', [membershipId, role]);
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'member.role_changed',
      entityType: 'membership',
      entityId: membershipId,
      before: { role: membership.role },
      after: { role },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id: membershipId, role };
  }

  async revoke(principal: Principal, membershipId: string) {
    const membership = await this.db.one<{ id: string; user_id: string }>(
      'select id, user_id from memberships where id = $1 and tenant_id = $2',
      [membershipId, principal.tenantId],
    );
    if (!membership) throw AppError.notFound('MEMBERSHIP_NOT_FOUND', 'Membership not found');
    if (membership.user_id === principal.userId) throw AppError.forbidden('SELF_REVOKE', 'You cannot remove your own access');

    await this.db.query(`update memberships set status = 'REVOKED' where id = $1`, [membershipId]);
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'member.revoked',
      entityType: 'membership',
      entityId: membershipId,
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id: membershipId, status: 'REVOKED' };
  }
}
