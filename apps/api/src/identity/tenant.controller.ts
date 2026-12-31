import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { TenantService } from './tenant.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/errors';

@Controller('v1')
export class TenantController {
  constructor(
    private readonly tenant: TenantService,
    private readonly audit: AuditService,
  ) {}

  @Get('tenant')
  async profile(@CurrentPrincipal() principal: Principal) {
    return this.tenant.profile(principal);
  }

  @Get('onboarding')
  async onboarding(@CurrentPrincipal() principal: Principal) {
    return this.tenant.onboarding(principal);
  }

  @Require('settings:manage')
  @Patch('tenant/settings/:key')
  async updateSetting(@CurrentPrincipal() principal: Principal, @Param('key') key: string, @Body() body: Record<string, unknown>) {
    return this.tenant.updateSettings(principal, key, body.value ?? body);
  }

  @Get('tenant/members')
  async members(@CurrentPrincipal() principal: Principal) {
    return { items: await this.tenant.members(principal) };
  }

  @Require('user:invite')
  @Post('tenant/members/invite')
  async invite(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    if (!body.email) throw AppError.badRequest('EMAIL_REQUIRED', 'Email is required');
    return this.tenant.invite(principal, { email: String(body.email), role: String(body.role ?? 'VIEWER') });
  }

  @Require('role:assign')
  @Post('tenant/members/:id/role')
  async changeRole(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.tenant.changeRole(principal, id, String(body.role ?? ''));
  }

  @Require('user:manage')
  @Post('tenant/members/:id/revoke')
  async revoke(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.tenant.revoke(principal, id);
  }

  @Require('audit:read')
  @Get('audit')
  async auditLog(@CurrentPrincipal() principal: Principal) {
    return { items: await this.audit.list({ tenantId: principal.tenantId, limit: 150 }) };
  }

  @Require('audit:read')
  @Get('audit/verify')
  async verify(@CurrentPrincipal() principal: Principal) {
    return this.audit.verifyChain(principal.tenantId);
  }
}
