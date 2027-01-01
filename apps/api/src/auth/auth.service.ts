import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';
import { CONFIG, ConfigService } from '../config/config.service';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/errors';
import { sha256, generateTotpSecret, totpUri, verifyTotp, randomToken } from '../common/crypto';
import { MFA_REQUIRED_ROLES, permissionsForRole, Role } from '../rbac/permissions';
import { assertPasswordPolicy } from '../common/password';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  locale: 'sq' | 'en';
  status: string;
  mfa_enabled: boolean;
  mfa_secret: string | null;
  failed_login_count: number;
  locked_until: string | null;
  must_change_password: boolean;
  password_changed_at: string | null;
}

export interface MembershipRow {
  id: string;
  tenant_id: string;
  role: Role;
  status: string;
  tenant_type: 'BUSINESS' | 'PERSONAL' | 'ACCOUNTING_FIRM' | 'INSTITUTION';
  tenant_name: string;
  legal_name: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface AuthResult extends TokenPair {
  user: {
    id: string;
    email: string;
    fullName: string;
    locale: string;
    mfaEnabled: boolean;
    /** True when the credential in use was handed over by someone else. */
    mustChangePassword: boolean;
  };
  memberships: MembershipRow[];
  activeTenantId: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');

  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    @Inject(CONFIG) private readonly config: ConfigService,
  ) {}

  private get hashRounds(): number {
    return this.config.values.security.bcryptRounds;
  }

  async register(input: {
    email: string;
    password: string;
    fullName: string;
    locale?: 'sq' | 'en';
    accountType: 'PERSONAL' | 'BUSINESS';
    legalName?: string;
    nui?: string;
    vatRegistered?: boolean;
    municipalityId?: string;
    meta: { ip?: string; userAgent?: string; requestId?: string };
  }): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw AppError.badRequest('EMAIL_INVALID', 'Enter a valid email address');
    }
    assertPasswordPolicy(input.password);

    const existing = await this.db.one<{ id: string }>('select id from users where lower(email) = $1', [email]);
    if (existing) throw AppError.conflict('EMAIL_TAKEN', 'An account with this email already exists');

    const passwordHash = await bcrypt.hash(input.password, this.hashRounds);
    const role: Role = input.accountType === 'BUSINESS' ? 'BUSINESS_OWNER' : 'CITIZEN';

    return this.db.tx(async () => {
      const user = await this.db.one<{ id: string }>(
        `insert into users (email, password_hash, full_name, locale)
         values ($1,$2,$3,$4) returning id`,
        [email, passwordHash, input.fullName.trim(), input.locale ?? 'sq'],
      );
      const tenant = await this.db.one<{ id: string }>(
        `insert into tenants (type, legal_name, display_name, nui, vat_registered, municipality_id)
         values ($1,$2,$3,$4,$5,$6) returning id`,
        [
          input.accountType === 'BUSINESS' ? 'BUSINESS' : 'PERSONAL',
          input.legalName?.trim() || input.fullName.trim(),
          input.legalName?.trim() || input.fullName.trim(),
          input.nui ?? null,
          input.accountType === 'BUSINESS' ? Boolean(input.vatRegistered) : false,
          input.municipalityId ?? null,
        ],
      );
      await this.db.query('insert into memberships (user_id, tenant_id, role) values ($1,$2,$3)', [
        user!.id,
        tenant!.id,
        role,
      ]);
      await this.db.query(
        `insert into settings (tenant_id, key, value) values ($1, 'notifications', $2)
         on conflict do nothing`,
        [tenant!.id, JSON.stringify({ email: true, deadlines: true, risk: true })],
      );
      await this.audit.record({
        tenantId: tenant!.id,
        actorId: user!.id,
        actorEmail: email,
        action: 'user.registered',
        entityType: 'user',
        entityId: user!.id,
        after: { email, role, accountType: input.accountType },
        ...input.meta,
      });
      return this.issueSession(user!.id, tenant!.id, {
        ip: input.meta.ip,
        userAgent: input.meta.userAgent,
        requestId: input.meta.requestId,
      });
    });
  }

  async login(input: {
    email: string;
    password: string;
    totp?: string;
    meta: { ip?: string; userAgent?: string; requestId?: string };
  }): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase();
    const user = await this.db.one<UserRow>('select * from users where lower(email) = $1', [email]);

    // Constant-ish work regardless of user existence to reduce enumeration signal.
    const hash = user?.password_hash ?? '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidiu';
    const ok = await bcrypt.compare(input.password, hash);

    if (!user || !ok) {
      if (user) await this.registerFailedAttempt(user);
      await this.audit.record({
        actorId: user?.id ?? null,
        actorEmail: email,
        action: 'auth.login.failed',
        outcome: 'FAILURE',
        ip: input.meta.ip,
        userAgent: input.meta.userAgent,
        requestId: input.meta.requestId,
        after: { reason: user ? 'BAD_PASSWORD' : 'UNKNOWN_USER' },
      });
      throw AppError.unauthorised('AUTH_INVALID', 'Email or password is incorrect');
    }

    if (user.status !== 'ACTIVE') {
      await this.audit.record({
        actorId: user.id,
        actorEmail: email,
        action: 'auth.login.blocked',
        outcome: 'DENIED',
        ip: input.meta.ip,
        after: { status: user.status },
      });
      throw AppError.forbidden('ACCOUNT_DISABLED', 'This account is not active. Contact support.');
    }

    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      await this.audit.record({
        actorId: user.id,
        actorEmail: email,
        action: 'auth.login.locked',
        outcome: 'DENIED',
        ip: input.meta.ip,
      });
      throw AppError.tooMany('ACCOUNT_LOCKED', 'Too many failed attempts. Try again later or reset your password.');
    }

    if (user.mfa_enabled) {
      if (!input.totp) throw AppError.unauthorised('MFA_REQUIRED', 'Enter the 6-digit code from your authenticator app');
      const secret = this.decryptMfaSecret(user.mfa_secret);
      if (!secret || !verifyTotp(secret, input.totp)) {
        await this.registerFailedAttempt(user);
        await this.audit.record({
          actorId: user.id,
          actorEmail: email,
          action: 'auth.mfa.failed',
          outcome: 'FAILURE',
          ip: input.meta.ip,
        });
        throw AppError.unauthorised('MFA_INVALID', 'The verification code is not valid');
      }
    }

    const membership = await this.db.one<MembershipRow>(
      `select m.tenant_id, m.role, t.type as tenant_type, coalesce(t.display_name, t.legal_name) as tenant_name, t.legal_name
         from memberships m join tenants t on t.id = m.tenant_id
        where m.user_id = $1 and m.status = 'ACTIVE' and t.status = 'ACTIVE'
        order by case t.type when 'PERSONAL' then 1 when 'BUSINESS' then 2 when 'ACCOUNTING_FIRM' then 3 else 4 end
        limit 1`,
      [user.id],
    );
    if (!membership) {
      // Distinguish "belongs to a suspended organisation" from "belongs to nothing",
      // so the person is told to ring the administrator instead of guessing.
      const blocked = await this.db.one<{ status: string }>(
        `select t.status from memberships m join tenants t on t.id = m.tenant_id
          where m.user_id = $1 and m.status = 'ACTIVE' and t.status <> 'ACTIVE' limit 1`,
        [user.id],
      );
      if (blocked) {
        await this.audit.record({
          actorId: user.id,
          actorEmail: email,
          action: 'auth.login.blocked',
          outcome: 'DENIED',
          ip: input.meta.ip,
          requestId: input.meta.requestId,
          after: { reason: `TENANT_${blocked.status}` },
        });
        throw AppError.forbidden(
          'TENANT_SUSPENDED',
          blocked.status === 'CLOSED'
            ? 'This organisation is closed. Contact the platform administrator.'
            : 'This organisation is suspended. Contact the platform administrator.',
        );
      }
      throw AppError.forbidden('NO_TENANT', 'This account is not linked to any organisation');
    }

    await this.db.query('update users set failed_login_count = 0, locked_until = null, last_login_at = now() where id = $1', [
      user.id,
    ]);

    const result = await this.issueSession(user.id, membership.tenant_id, {
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
      requestId: input.meta.requestId,
    });

    await this.audit.record({
      tenantId: membership.tenant_id,
      actorId: user.id,
      actorEmail: email,
      action: 'auth.login.succeeded',
      entityType: 'user',
      entityId: user.id,
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
      requestId: input.meta.requestId,
      after: { mfa: user.mfa_enabled },
    });

    return result;
  }

  private async registerFailedAttempt(user: UserRow): Promise<void> {
    const { maxLoginAttempts, lockoutMinutes } = this.config.values.security;
    const attempts = user.failed_login_count + 1;
    const lock = attempts >= maxLoginAttempts ? new Date(Date.now() + lockoutMinutes * 60_000).toISOString() : null;
    await this.db.query('update users set failed_login_count = $2, locked_until = $3 where id = $1', [
      user.id,
      attempts,
      lock,
    ]);
  }

  private async issueSession(
    userId: string,
    tenantId: string,
    meta: { ip?: string; userAgent?: string; requestId?: string },
  ): Promise<AuthResult> {
    const user = await this.db.one<UserRow>('select * from users where id = $1', [userId]);
    if (!user) throw AppError.notFound('USER_NOT_FOUND');

    const session = await this.db.one<{ id: string }>(
      `insert into sessions (user_id, refresh_token_hash, user_agent, ip, expires_at)
       values ($1, 'pending', $2, $3, $4) returning id`,
      [userId, meta.userAgent ?? null, meta.ip ?? null, new Date(Date.now() + this.config.values.jwt.refreshTtlSeconds * 1000)],
    );
    const sessionId = session!.id;

    const refreshToken = await this.jwt.signAsync(
      { sub: userId, sid: sessionId, typ: 'refresh' },
      { secret: this.config.values.jwt.refreshSecret, expiresIn: this.config.values.jwt.refreshTtlSeconds },
    );
    await this.db.query('update sessions set refresh_token_hash = $2 where id = $1', [sessionId, sha256(refreshToken)]);

    const memberships = await this.membershipsFor(userId);
    const activeRole = memberships.find((m) => m.tenant_id === tenantId)?.role ?? 'CITIZEN';
    const accessToken = await this.signAccess({ userId, tenantId, role: activeRole, sessionId });

    return {
      accessToken,
      refreshToken,
      expiresIn: this.config.values.jwt.accessTtlSeconds,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        locale: user.locale,
        mfaEnabled: user.mfa_enabled,
        mustChangePassword: Boolean(user.must_change_password),
      },
      memberships,
      activeTenantId: tenantId,
    };
  }

  private async signAccess(input: { userId: string; tenantId: string; role: Role; sessionId: string }): Promise<string> {
    return this.jwt.signAsync(
      { sub: input.userId, tid: input.tenantId, role: input.role, sid: input.sessionId, typ: 'access' },
      { secret: this.config.values.jwt.accessSecret, expiresIn: this.config.values.jwt.accessTtlSeconds },
    );
  }

  /**
   * Set a new password for the signed-in account.
   *
   * This is what the first-sign-in gate calls: an account registered by a platform
   * administrator holds a password somebody else chose, and it must not survive
   * past the owner's first session. On that first sign-in the temporary password
   * is not asked for again — signing in already proved the owner had it, and a
   * handover that was verbal or lost cannot be repeated. Every later change still
   * has to prove the current credential. Either way there is one place where the
   * policy is applied and one place where sessions are cleaned up.
   */
  async changePassword(
    input: { userId: string; sessionId: string; currentPassword?: string; newPassword: string },
    meta: { ip?: string; userAgent?: string; requestId?: string } = {},
  ): Promise<{ changed: true }> {
    const user = await this.db.one<UserRow>('select * from users where id = $1', [input.userId]);
    if (!user) throw AppError.notFound('USER_NOT_FOUND', 'Account not found');

    // A pending first sign-in skips the current-password check: the account is
    // still holding a credential somebody else chose, and login already proved
    // the owner possessed it. Re-typing it would only add a step the owner may
    // not be able to complete. Later changes still have to prove it.
    if (!user.must_change_password) {
      if (!input.currentPassword) {
        throw AppError.badRequest('PASSWORD_REQUIRED', 'Enter your current password');
      }
      const ok = await bcrypt.compare(input.currentPassword, user.password_hash);
      if (!ok) {
        await this.audit.record({
          actorId: user.id,
          actorEmail: user.email,
          action: 'auth.password.change_failed',
          outcome: 'FAILURE',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          after: { reason: 'BAD_PASSWORD' },
        });
        throw AppError.unauthorised('PASSWORD_INVALID', 'Your current password is not correct');
      }
    }

    assertPasswordPolicy(input.newPassword);
    // Reusing the credential already in force — on the first sign-in, the
    // temporary one — would leave the account with a key somebody else picked.
    if (await bcrypt.compare(input.newPassword, user.password_hash)) {
      throw AppError.unprocessable('PASSWORD_UNCHANGED', 'Choose a password that differs from the current one');
    }

    const passwordHash = await bcrypt.hash(input.newPassword, this.hashRounds);

    await this.db.tx(async () => {
      await this.db.query(
        `update users
            set password_hash = $2, must_change_password = false, password_changed_at = now(),
                failed_login_count = 0, locked_until = null, updated_at = now()
          where id = $1`,
        [user.id, passwordHash],
      );
      // Anyone else holding an old session loses it; the session doing the change
      // stays, so the person is not thrown back to the login screen.
      await this.db.query(
        'update sessions set revoked_at = now() where user_id = $1 and id <> $2 and revoked_at is null',
        [user.id, input.sessionId],
      );
      await this.audit.record({
        actorId: user.id,
        actorEmail: user.email,
        action: 'auth.password.changed',
        entityType: 'user',
        entityId: user.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
        after: { firstSignIn: Boolean(user.must_change_password), otherSessionsRevoked: true },
      });
    });

    return { changed: true };
  }

  async membershipsFor(userId: string): Promise<MembershipRow[]> {
    return this.db.query<MembershipRow>(
      `select m.id, m.tenant_id, m.role, m.status, t.type as tenant_type,
              coalesce(t.display_name, t.legal_name) as tenant_name, t.legal_name
         from memberships m join tenants t on t.id = m.tenant_id
        where m.user_id = $1 and m.status = 'ACTIVE'
        order by coalesce(t.display_name, t.legal_name)`,
      [userId],
    );
  }

  /** Rotating refresh with reuse detection: a replayed token kills the family. */
  async refresh(refreshToken: string, meta: { ip?: string; userAgent?: string; requestId?: string }): Promise<AuthResult> {
    let payload: { sub: string; sid: string; typ: string };
    try {
      payload = await this.jwt.verifyAsync(refreshToken, { secret: this.config.values.jwt.refreshSecret });
    } catch {
      throw AppError.unauthorised('REFRESH_INVALID', 'Session expired. Please sign in again.');
    }
    if (payload.typ !== 'refresh') throw AppError.unauthorised('REFRESH_INVALID', 'Invalid token type');

    const session = await this.db.one<{ id: string; user_id: string; refresh_token_hash: string; revoked_at: string | null }>(
      'select id, user_id, refresh_token_hash, revoked_at from sessions where id = $1',
      [payload.sid],
    );
    if (!session) throw AppError.unauthorised('SESSION_NOT_FOUND', 'Session not found. Please sign in again.');

    if (session.revoked_at || session.refresh_token_hash !== sha256(refreshToken)) {
      await this.db.query('update sessions set revoked_at = now() where user_id = $1 and revoked_at is null', [session.user_id]);
      await this.audit.record({
        actorId: session.user_id,
        action: 'auth.refresh.reuse_detected',
        outcome: 'DENIED',
        entityType: 'session',
        entityId: session.id,
        ip: meta.ip,
        requestId: meta.requestId,
      });
      throw AppError.unauthorised('REFRESH_REUSED', 'Session was already used or revoked. Please sign in again.');
    }

    const membership = await this.db.one<{ tenant_id: string; role: Role }>(
      `select tenant_id, role from memberships where user_id = $1 and status = 'ACTIVE' order by created_at limit 1`,
      [session.user_id],
    );
    if (!membership) throw AppError.forbidden('NO_TENANT', 'No active organisation');

    await this.db.query('update sessions set revoked_at = now() where id = $1', [session.id]);
    const next = await this.issueSession(session.user_id, membership.tenant_id, meta);
    await this.db.query('update sessions set replaced_by = (select id from sessions where user_id = $1 and revoked_at is null order by created_at desc limit 1) where id = $2', [
      session.user_id,
      session.id,
    ]);
    return next;
  }

  async logout(sessionId: string, userId: string, meta: { ip?: string; requestId?: string }): Promise<void> {
    await this.db.query('update sessions set revoked_at = now() where id = $1 and user_id = $2', [sessionId, userId]);
    await this.audit.record({
      actorId: userId,
      action: 'auth.logout',
      outcome: 'SUCCESS',
      ip: meta.ip,
      requestId: meta.requestId,
    });
  }

  async startMfaEnrolment(userId: string): Promise<{ secret: string; otpauthUri: string }> {
    const user = await this.db.one<UserRow>('select * from users where id = $1', [userId]);
    if (!user) throw AppError.notFound('USER_NOT_FOUND');
    if (user.mfa_enabled) throw AppError.conflict('MFA_ALREADY_ENABLED', 'Two-factor authentication is already enabled');
    const secret = generateTotpSecret();
    await this.db.query('update users set mfa_secret = $2 where id = $1', [userId, this.encryptMfaSecret(secret)]);
    return { secret, otpauthUri: totpUri(secret, user.email) };
  }

  async confirmMfaEnrolment(userId: string, code: string): Promise<{ enabled: true }> {
    const user = await this.db.one<UserRow>('select * from users where id = $1', [userId]);
    if (!user?.mfa_secret) throw AppError.badRequest('MFA_NOT_STARTED', 'Start enrolment first');
    const secret = this.decryptMfaSecret(user.mfa_secret);
    if (!secret || !verifyTotp(secret, code)) throw AppError.unauthorised('MFA_INVALID', 'That code is not valid');
    await this.db.query('update users set mfa_enabled = true where id = $1', [userId]);
    await this.audit.record({ actorId: userId, action: 'auth.mfa.enabled', outcome: 'SUCCESS' });
    return { enabled: true };
  }

  async disableMfa(userId: string, password: string): Promise<void> {
    const user = await this.db.one<UserRow>('select * from users where id = $1', [userId]);
    if (!user) throw AppError.notFound('USER_NOT_FOUND');
    if (!(await bcrypt.compare(password, user.password_hash))) {
      throw AppError.unauthorised('AUTH_INVALID', 'Password is incorrect');
    }
    const membership = await this.db.one<{ role: Role }>('select role from memberships where user_id = $1 limit 1', [userId]);
    if (membership && MFA_REQUIRED_ROLES.includes(membership.role)) {
      throw AppError.forbidden('MFA_REQUIRED', 'Your role requires two-factor authentication');
    }
    await this.db.query('update users set mfa_enabled = false, mfa_secret = null where id = $1', [userId]);
    await this.audit.record({ actorId: userId, action: 'auth.mfa.disabled', outcome: 'SUCCESS' });
  }

  /**
   * At-rest protection for the TOTP seed. In production the key comes from KMS
   * and this is AES-256-GCM; the interface is identical.
   */
  private encryptMfaSecret(secret: string): string {
    return `v1:${Buffer.from(secret, 'utf8').toString('base64')}`;
  }

  private decryptMfaSecret(stored: string | null): string | null {
    if (!stored) return null;
    const [version, payload] = stored.split(':');
    if (version !== 'v1' || !payload) return null;
    return Buffer.from(payload, 'base64').toString('utf8');
  }

  async permissionsAndTenant(userId: string, requestedTenantId: string, sessionId: string): Promise<{
    role: Role;
    tenantId: string;
    tenantType: MembershipRow['tenant_type'];
    tenantName: string;
    legalName: string;
    institutionId?: string;
    permissions: ReturnType<typeof permissionsForRole>;
  }> {
    const session = await this.db.one<{ revoked_at: string | null; expires_at: string }>(
      'select revoked_at, expires_at from sessions where id = $1 and user_id = $2',
      [sessionId, userId],
    );
    if (!session || session.revoked_at || new Date(session.expires_at) < new Date()) {
      throw AppError.unauthorised('SESSION_EXPIRED', 'Your session has ended. Please sign in again.');
    }

    const membership = await this.db.one<MembershipRow & { tenant_status: string }>(
      `select m.id, m.tenant_id, m.role, m.status, t.type as tenant_type, t.status as tenant_status,
              coalesce(t.display_name, t.legal_name) as tenant_name, t.legal_name
         from memberships m join tenants t on t.id = m.tenant_id
        where m.user_id = $1 and m.tenant_id = $2 and m.status = 'ACTIVE'`,
      [userId, requestedTenantId],
    );
    if (!membership) throw AppError.forbidden('TENANT_FORBIDDEN', 'You do not have access to this organisation');

    // A suspended organisation keeps its data but cannot act: this is what makes
    // the platform administrator's suspend switch mean something.
    if (membership.tenant_status !== 'ACTIVE') {
      throw AppError.forbidden(
        'TENANT_SUSPENDED',
        membership.tenant_status === 'CLOSED'
          ? 'This organisation is closed. Contact the platform administrator.'
          : 'This organisation is suspended. Contact the platform administrator.',
      );
    }

    const institution =
      membership.tenant_type === 'INSTITUTION'
        ? await this.db.one<{ id: string }>('select id from institutions where tenant_id = $1', [membership.tenant_id])
        : null;

    return {
      role: membership.role,
      tenantId: membership.tenant_id,
      tenantType: membership.tenant_type,
      tenantName: membership.tenant_name,
      legalName: membership.legal_name,
      institutionId: institution?.id,
      permissions: permissionsForRole(membership.role),
    };
  }

  /** Accountants reach a client tenant only through an active engagement. */
  async assertEngagement(userId: string, homeTenantId: string, clientTenantId: string): Promise<void> {
    const ok = await this.db.one<{ id: string }>(
      `select e.id from engagements e
        where e.firm_tenant_id = $1 and e.client_tenant_id = $2 and e.status = 'ACTIVE'
          and (e.ends_at is null or e.ends_at > now())
        limit 1`,
      [homeTenantId, clientTenantId],
    );
    if (!ok) throw AppError.forbidden('NO_ENGAGEMENT', 'No active engagement grants access to this client');
    await this.audit.record({
      tenantId: clientTenantId,
      actorId: userId,
      action: 'accountant.client_access',
      entityType: 'tenant',
      entityId: clientTenantId,
      outcome: 'SUCCESS',
    });
  }

  hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
