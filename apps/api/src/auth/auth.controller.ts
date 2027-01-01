import { Body, Controller, Get, Headers, Post, Req } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AllowPendingPassword, Public } from '../rbac/request-context';
import { AuthenticatedRequest, CurrentPrincipal, Principal } from '../rbac/request-context';
import { AppError } from '../common/errors';
import { MFA_REQUIRED_ROLES } from '../rbac/permissions';

function meta(req: AuthenticatedRequest) {
  return {
    ip: req.ip,
    userAgent: String(req.headers['user-agent'] ?? ''),
    requestId: String(req.headers['x-request-id'] ?? ''),
  };
}

@Controller('v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  async register(@Body() body: Record<string, unknown>, @Req() req: AuthenticatedRequest) {
    const accountType = body.accountType === 'BUSINESS' ? 'BUSINESS' : 'PERSONAL';
    return this.auth.register({
      email: String(body.email ?? ''),
      password: String(body.password ?? ''),
      fullName: String(body.fullName ?? ''),
      locale: body.locale === 'en' ? 'en' : 'sq',
      accountType,
      legalName: body.legalName ? String(body.legalName) : undefined,
      nui: body.nui ? String(body.nui) : undefined,
      vatRegistered: Boolean(body.vatRegistered),
      municipalityId: body.municipalityId ? String(body.municipalityId) : undefined,
      meta: meta(req),
    });
  }

  @Public()
  @Post('login')
  async login(@Body() body: Record<string, unknown>, @Req() req: AuthenticatedRequest) {
    if (!body.email || !body.password) {
      throw AppError.badRequest('CREDENTIALS_REQUIRED', 'Email and password are required');
    }
    return this.auth.login({
      email: String(body.email),
      password: String(body.password),
      totp: body.totp ? String(body.totp) : undefined,
      meta: meta(req),
    });
  }

  @Public()
  @Post('refresh')
  async refresh(@Body() body: Record<string, unknown>, @Req() req: AuthenticatedRequest) {
    if (!body.refreshToken) throw AppError.badRequest('REFRESH_REQUIRED', 'Refresh token is required');
    return this.auth.refresh(String(body.refreshToken), meta(req));
  }

  @AllowPendingPassword()
  @Post('logout')
  async logout(@CurrentPrincipal() principal: Principal, @Req() req: AuthenticatedRequest) {
    await this.auth.logout(principal.sessionId, principal.userId, meta(req));
    return { ok: true };
  }

  @AllowPendingPassword()
  @Get('me')
  async me(@CurrentPrincipal() principal: Principal, @Headers('x-tenant-id') _tenant: string) {
    const memberships = await this.auth.membershipsFor(principal.userId);
    return {
      user: {
        id: principal.userId,
        email: principal.email,
        fullName: principal.fullName,
        locale: principal.locale,
      },
      tenant: {
        id: principal.tenantId,
        type: principal.tenantType,
        name: principal.tenantName,
        role: principal.role,
      },
      institutionId: principal.institutionId ?? null,
      permissions: principal.permissions,
      memberships: memberships.map((m) => ({
        tenantId: m.tenant_id,
        role: m.role,
        type: m.tenant_type,
        name: m.tenant_name,
      })),
      mustChangePassword: principal.mustChangePassword,
      mfaEnrolmentRecommended: MFA_REQUIRED_ROLES.includes(principal.role),
    };
  }

  /**
   * Set a new password. This is the one action a freshly provisioned account may
   * perform besides signing out, which is why the gate lets it through.
   */
  @AllowPendingPassword()
  @Post('password')
  async changePassword(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>, @Req() req: AuthenticatedRequest) {
    return this.auth.changePassword(
      {
        userId: principal.userId,
        sessionId: principal.sessionId,
        currentPassword: String(body.currentPassword ?? ''),
        newPassword: String(body.newPassword ?? ''),
      },
      meta(req),
    );
  }

  @Post('mfa/enrol')
  async enrol(@CurrentPrincipal() principal: Principal) {
    return this.auth.startMfaEnrolment(principal.userId);
  }

  @Post('mfa/verify')
  async verify(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    if (!body.code) throw AppError.badRequest('CODE_REQUIRED', 'Verification code is required');
    return this.auth.confirmMfaEnrolment(principal.userId, String(body.code));
  }

  @Post('mfa/disable')
  async disable(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    if (!body.password) throw AppError.badRequest('PASSWORD_REQUIRED', 'Password is required');
    await this.auth.disableMfa(principal.userId, String(body.password));
    return { enabled: false };
  }
}
