import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { CONFIG, ConfigService } from '../config/config.service';
import { DatabaseService } from '../db/database.service';
import { AppError } from '../common/errors';
import { AuthService } from './auth.service';
import {
  ALLOW_PENDING_PASSWORD,
  AuthenticatedRequest,
  IS_PUBLIC,
  Principal,
  REQUIRE_PERMISSION,
} from '../rbac/request-context';
import { Permission, permissionsForRole } from '../rbac/permissions';

/**
 * Single authorisation gate: authenticates the token, resolves the tenant
 * (never trusting a client-supplied identity), loads the membership, and
 * enforces the route's declared permission.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly auth: AuthService,
    private readonly db: DatabaseService,
    @Inject(CONFIG) private readonly config: ConfigService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();

    if (isPublic) return true;

    const header = req.headers['authorization'];
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw AppError.unauthorised('AUTH_REQUIRED', 'Sign in to continue');

    let payload: { sub: string; tid: string; sid: string; role: string; typ: string };
    try {
      payload = await this.jwt.verifyAsync(token, { secret: this.config.values.jwt.accessSecret });
    } catch {
      throw AppError.unauthorised('AUTH_EXPIRED', 'Your session has expired');
    }
    if (payload.typ !== 'access') throw AppError.unauthorised('AUTH_INVALID', 'Invalid token type');

    const requestedTenantHeader = req.headers['x-tenant-id'];
    const requestedTenant = typeof requestedTenantHeader === 'string' ? requestedTenantHeader : payload.tid;

    const user = await this.db.one<{
      id: string;
      email: string;
      full_name: string;
      locale: 'sq' | 'en';
      status: string;
      must_change_password: boolean;
    }>(
      'select id, email, full_name, locale, status, must_change_password from users where id = $1',
      [payload.sub],
    );
    if (!user || user.status !== 'ACTIVE') throw AppError.forbidden('ACCOUNT_DISABLED', 'Account is not active');

    // Switching tenant is allowed only through an active engagement (accountant
    // model). Membership alone is not enough to act on another organisation.
    if (requestedTenant !== payload.tid) {
      await this.auth.assertEngagement(user.id, payload.tid, requestedTenant);
    }

    const resolved = await this.auth.permissionsAndTenant(user.id, requestedTenant, payload.sid);

    // The reader's language, not the account's registration language: the API
    // phrases text (assistant answers, notifications, risk explanations) and has
    // to match the interface the person is looking at.
    const localeHeader = req.headers['x-locale'];
    const locale: 'sq' | 'en' =
      localeHeader === 'en' || localeHeader === 'sq' ? localeHeader : user.locale;

    const principal: Principal = {
      userId: user.id,
      email: user.email,
      fullName: user.full_name,
      sessionId: payload.sid,
      tenantId: resolved.tenantId,
      tenantType: resolved.tenantType,
      tenantName: resolved.tenantName,
      role: resolved.role,
      permissions: permissionsForRole(resolved.role),
      institutionId: resolved.institutionId,
      locale,
      mustChangePassword: Boolean(user.must_change_password),
      isImpersonation: false,
      ip: req.ip ?? '',
      userAgent: String(req.headers['user-agent'] ?? ''),
      requestId: String(req.headers['x-request-id'] ?? ''),
    };
    req.principal = principal;

    // A password handed over by an administrator is a way in, not a credential to
    // keep: until the owner replaces it, nothing else is served.
    const allowPending = this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_PASSWORD, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (principal.mustChangePassword && !allowPending) {
      throw AppError.forbidden(
        'PASSWORD_CHANGE_REQUIRED',
        'Set a new password before you continue — the one you signed in with was issued to you by someone else.',
      );
    }

    const required = this.reflector.getAllAndOverride<Permission[]>(REQUIRE_PERMISSION, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (required?.length) {
      const missing = required.filter((p) => !principal.permissions.includes(p));
      if (missing.length) {
        throw AppError.forbidden('PERMISSION_DENIED', `Your role does not allow this action (${missing.join(', ')})`);
      }
    }
    return true;
  }
}
