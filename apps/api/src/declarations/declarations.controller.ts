import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { DeclarationsService } from './declarations.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AppError } from '../common/errors';

@Controller('v1')
export class DeclarationsController {
  constructor(private readonly declarations: DeclarationsService) {}

  @Require('declaration:prepare')
  @Post('declarations')
  async prepare(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    const taxType = String(body.taxType ?? '').toUpperCase();
    if (!['VAT', 'CIT', 'PIT'].includes(taxType)) throw AppError.badRequest('TAX_TYPE_INVALID', 'taxType must be VAT, CIT or PIT');
    if (!body.periodStart || !body.periodEnd) throw AppError.badRequest('PERIOD_REQUIRED', 'periodStart and periodEnd are required');
    return this.declarations.prepare(principal, {
      taxType: taxType as 'VAT',
      periodStart: String(body.periodStart),
      periodEnd: String(body.periodEnd),
      computationId: body.computationId ? String(body.computationId) : undefined,
    });
  }

  @Require('declaration:prepare')
  @Get('declarations')
  async list(@CurrentPrincipal() principal: Principal) {
    return { items: await this.declarations.list(principal) };
  }

  @Require('declaration:prepare')
  @Get('declarations/:id')
  async get(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.declarations.get(principal, id);
  }

  @Require('declaration:prepare')
  @Post('declarations/:id/review')
  async review(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.declarations.submitForReview(principal, id);
  }

  @Require('declaration:approve')
  @Post('declarations/:id/approve')
  async approve(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.declarations.approve(principal, id);
  }

  @Require('declaration:submit')
  @Post('declarations/:id/submit')
  async submit(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.declarations.submit(principal, id, {
      reference: body.reference ? String(body.reference) : undefined,
      acknowledgeUnverified: Boolean(body.acknowledgeUnverified),
    });
  }

  @Require('declaration:prepare')
  @Post('declarations/:id/amend')
  async amend(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.declarations.amend(principal, id, String(body.reason ?? ''));
  }
}
