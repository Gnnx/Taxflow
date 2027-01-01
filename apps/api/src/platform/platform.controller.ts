import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AppError } from '../common/errors';
import { PlatformService } from './platform.service';

/**
 * Platform administration — reachable only with `platform:admin`.
 *
 * This is deliberately not a "god mode" API: it manages organisations (the unit
 * that signs up, pays and is suspended) and never reads another tenant's
 * invoices, documents or tax figures. Support access inside a client's data
 * would need its own grant, with its own audit trail.
 */
@Require('platform:admin')
@Controller('v1/platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('overview')
  async overview() {
    return this.platform.overview();
  }

  @Get('activity')
  async activity(@Query('limit') limit?: string) {
    return this.platform.activity(limit ? Number(limit) : undefined);
  }

  @Get('tenants')
  async tenants(@Query() query: Record<string, string>) {
    return this.platform.list({
      query: query.query,
      status: query.status,
      type: query.type,
      limit: query.limit ? Number(query.limit) : undefined,
    });
  }

  @Get('tenants/:id')
  async tenant(@Param('id') id: string) {
    return this.platform.detail(id);
  }

  @Post('tenants')
  async create(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    const owner = (body.owner ?? {}) as Record<string, unknown>;
    if (!owner.email) throw AppError.badRequest('OWNER_EMAIL_REQUIRED', 'Enter the email of the account owner');

    return this.platform.create(
      {
        legalName: String(body.legalName ?? ''),
        displayName: body.displayName ? String(body.displayName) : undefined,
        type: String(body.type ?? 'BUSINESS'),
        nui: body.nui ? String(body.nui) : undefined,
        vatNumber: body.vatNumber ? String(body.vatNumber) : undefined,
        vatRegistered: Boolean(body.vatRegistered),
        industry: body.industry ? String(body.industry) : undefined,
        municipalityId: body.municipalityId ? String(body.municipalityId) : undefined,
        owner: {
          fullName: String(owner.fullName ?? ''),
          email: String(owner.email),
          password: owner.password ? String(owner.password) : undefined,
          locale: owner.locale === 'en' ? 'en' : 'sq',
        },
        meta: { ip: principal.ip, userAgent: principal.userAgent, requestId: principal.requestId },
      },
      principal,
    );
  }

  /** What deleting this organisation would remove, so the confirmation is informed. */
  @Get('tenants/:id/deletion-preview')
  async deletionPreview(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.platform.deletionPreview(id, principal);
  }

  /**
   * Delete an organisation completely. The caller has to echo the organisation's
   * name in `confirm`; nothing is deleted on a near-miss, and the whole erasure
   * plus its audit entry commits or rolls back as one unit.
   */
  @Delete('tenants/:id')
  async delete(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.platform.purge(id, principal, {
      confirm: body?.confirm === undefined ? undefined : String(body.confirm),
      reason: body?.reason === undefined ? undefined : String(body.reason),
    });
  }

  /**
   * Correct the details of an organisation that was registered with a mistake:
   * registered name, display name, business number, VAT number, VAT flag,
   * industry, municipality and status. The kind of organisation, its members and
   * its data are out of reach here, and every field that moves is audited with
   * the value it had before.
   */
  @Patch('tenants/:id')
  async update(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.platform.update(id, body, principal);
  }
}
