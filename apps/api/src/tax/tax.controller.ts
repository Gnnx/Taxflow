import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { TaxService } from './tax.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AppError } from '../common/errors';
import { RulesService } from '../rules/rules.service';

@Controller('v1')
export class TaxController {
  constructor(
    private readonly tax: TaxService,
    private readonly rules: RulesService,
  ) {}

  @Require('tax:compute')
  @Post('tax/compute')
  async compute(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    const taxType = String(body.taxType ?? 'VAT').toUpperCase();
    const jurisdiction = body.jurisdiction ? String(body.jurisdiction) : 'XK';

    switch (taxType) {
      case 'VAT': {
        if (!body.periodStart || !body.periodEnd) {
          throw AppError.badRequest('PERIOD_REQUIRED', 'periodStart and periodEnd are required for VAT');
        }
        return this.tax.computeVat(principal, {
          periodStart: String(body.periodStart),
          periodEnd: String(body.periodEnd),
          jurisdiction,
        });
      }
      case 'CIT': {
        const year = Number(body.year);
        if (!Number.isInteger(year)) throw AppError.badRequest('YEAR_REQUIRED', 'year is required for CIT');
        return this.tax.computeCit(principal, { year, jurisdiction });
      }
      case 'PIT': {
        const year = Number(body.year);
        if (!Number.isInteger(year)) throw AppError.badRequest('YEAR_REQUIRED', 'year is required for PIT');
        return this.tax.computePit(principal, { year, jurisdiction });
      }
      case 'PROPERTY': {
        const year = Number(body.year);
        if (!body.propertyId || !Number.isInteger(year)) {
          throw AppError.badRequest('PROPERTY_REQUIRED', 'propertyId and year are required for property tax');
        }
        return this.tax.computePropertyTax(principal, { propertyId: String(body.propertyId), year, jurisdiction });
      }
      default:
        throw AppError.badRequest('TAX_TYPE_UNSUPPORTED', `Tax type ${taxType} is not supported by this endpoint`);
    }
  }

  @Require('tax:compute')
  @Get('tax/computations')
  async list(@CurrentPrincipal() principal: Principal, @Query('taxType') taxType?: string, @Query('limit') limit?: string) {
    const items = await this.tax.listComputations(principal.tenantId, {
      taxType,
      limit: limit ? Number(limit) : 50,
    });
    return { items };
  }

  @Require('tax:compute')
  @Get('tax/computations/:id')
  async get(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.tax.getComputation(principal.tenantId, id, principal.locale);
  }

  @Get('tax/position')
  async position(@CurrentPrincipal() principal: Principal, @Query('year') year?: string, @Query('month') month?: string) {
    const now = new Date();
    return this.tax.position(
      principal.tenantId,
      year ? Number(year) : now.getUTCFullYear(),
      month ? Number(month) : now.getUTCMonth() + 1,
    );
  }

  @Get('tax/deadlines')
  async deadlines(@CurrentPrincipal() principal: Principal) {
    return { items: await this.tax.upcomingDeadlines(principal.tenantId) };
  }

  @Get('rules/packs')
  async packs() {
    return { items: await this.rules.list() };
  }

  @Get('rules/packs/:id')
  async pack(@Param('id') id: string) {
    const pack = await this.rules.loadById(id);
    const rules = await this.rules.rulesForPack(id);
    return { pack, rules };
  }
}
