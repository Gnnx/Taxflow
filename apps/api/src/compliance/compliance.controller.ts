import { Controller, Get } from '@nestjs/common';
import { ComplianceService } from './compliance.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';

/**
 * The payment plan behind the dashboard card and the assistant. Read-only and
 * tenant-scoped: it answers "what do I pay next, and what is pulling my record
 * down" from the tenant's own obligations, documents, declarations and signals.
 */
@Controller('v1/compliance')
export class ComplianceController {
  constructor(private readonly compliance: ComplianceService) {}

  @Require('document:read')
  @Get('plan')
  async plan(@CurrentPrincipal() principal: Principal) {
    return this.compliance.plan(principal.tenantId, principal.locale);
  }
}
