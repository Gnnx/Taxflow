import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { InstitutionService } from './institution.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AppError } from '../common/errors';

@Controller('v1/institution')
export class InstitutionController {
  constructor(private readonly institution: InstitutionService) {}

  @Require('institution:dashboard')
  @Get('overview')
  async overview(@CurrentPrincipal() principal: Principal) {
    return this.institution.overview(principal);
  }

  @Require('institution:dashboard')
  @Get('taxpayers')
  async taxpayers(@CurrentPrincipal() principal: Principal) {
    return { items: await this.institution.taxpayers(principal) };
  }

  @Require('case:read')
  @Get('cases')
  async cases(@CurrentPrincipal() principal: Principal) {
    return { items: await this.institution.listCases(principal) };
  }

  @Require('case:read')
  @Get('cases/:id')
  async caseDetail(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.institution.caseDetail(principal, id);
  }

  @Require('case:manage')
  @Post('cases')
  async createCase(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    return this.institution.createCase(principal, {
      subject: String(body.subject ?? ''),
      category: body.category ? String(body.category) : undefined,
      priority: body.priority ? String(body.priority) : undefined,
      tenantId: body.tenantId ? String(body.tenantId) : undefined,
      grantId: body.grantId ? String(body.grantId) : undefined,
    });
  }

  @Require('case:manage')
  @Post('cases/:id/notes')
  async addNote(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.institution.addNote(principal, id, String(body.body ?? ''));
  }

  @Require('grant:manage')
  @Get('grants')
  async grants(@CurrentPrincipal() principal: Principal) {
    return { items: await this.institution.listGrants(principal) };
  }

  @Require('grant:manage')
  @Post('grants')
  async createGrant(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    if (!body.tenantId) throw AppError.badRequest('TAXPAYER_REQUIRED', 'tenantId is required');
    return this.institution.createGrant(principal, {
      tenantId: String(body.tenantId),
      purpose: String(body.purpose ?? ''),
      legalBasis: String(body.legalBasis ?? ''),
      scope: (body.scope as Record<string, unknown>) ?? {},
      expiresAt: String(body.expiresAt ?? ''),
    });
  }

  @Require('grant:manage')
  @Post('grants/:id/revoke')
  async revoke(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.institution.revokeGrant(principal, id, String(body.reason ?? ''));
  }

  @Require('institution:dashboard')
  @Post('taxpayers/:tenantId/access')
  async access(@CurrentPrincipal() principal: Principal, @Param('tenantId') tenantId: string, @Body() body: Record<string, unknown>) {
    return this.institution.accessTaxpayer(principal, tenantId, String(body.purpose ?? ''));
  }

  @Require('audit:read')
  @Get('audit')
  async audit(@CurrentPrincipal() principal: Principal) {
    return { items: await this.institution.auditLog(principal) };
  }
}
