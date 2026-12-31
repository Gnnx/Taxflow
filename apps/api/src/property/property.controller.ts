import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { PropertyService } from './property.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AppError } from '../common/errors';

@Controller('v1')
export class PropertyController {
  constructor(private readonly property: PropertyService) {}

  @Get('municipalities')
  async municipalities() {
    return { items: await this.property.municipalities() };
  }

  @Get('municipalities/:id/rates')
  async rates(@Param('id') id: string, @Query('year') year?: string) {
    return { items: await this.property.rates(id, year ? Number(year) : new Date().getUTCFullYear()) };
  }

  @Require('property:read')
  @Get('properties')
  async list(@CurrentPrincipal() principal: Principal) {
    return { items: await this.property.listProperties(principal) };
  }

  @Require('property:manage')
  @Post('properties')
  async create(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    const category = String(body.category ?? '').toUpperCase();
    const allowed = ['RESIDENTIAL', 'COMMERCIAL', 'AGRICULTURAL', 'CONSTRUCTION_LAND', 'OTHER'];
    if (!allowed.includes(category)) throw AppError.badRequest('CATEGORY_INVALID', 'A valid property category is required');
    if (!body.municipalityId) throw AppError.badRequest('MUNICIPALITY_REQUIRED', 'A municipality is required');
    return this.property.createProperty(principal, {
      label: String(body.label ?? ''),
      address: String(body.address ?? ''),
      municipalityId: String(body.municipalityId),
      category: category as 'RESIDENTIAL',
      zone: body.zone ? String(body.zone) : undefined,
      areaM2: Number(body.areaM2),
      valuationBase: Number(body.valuationBase),
      valuationYear: Number(body.valuationYear ?? new Date().getUTCFullYear()),
      valuationSource: body.valuationSource ? String(body.valuationSource) : undefined,
      ownershipShare: body.ownershipShare ? Number(body.ownershipShare) : undefined,
      isPrimaryResidence: Boolean(body.isPrimaryResidence),
      cadastralReferenceText: body.cadastralReferenceText ? String(body.cadastralReferenceText) : undefined,
    });
  }

  @Require('property:read')
  @Post('properties/:id/compute')
  async compute(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const year = Number(body.year ?? new Date().getUTCFullYear());
    return this.property.compute(principal, id, year);
  }

  @Require('property:read')
  @Get('properties/bills')
  async bills(@CurrentPrincipal() principal: Principal, @Query('year') year?: string) {
    return { items: await this.property.listBills(principal, year ? Number(year) : undefined) };
  }

  @Require('property_bill:upload')
  @Post('properties/:id/bills')
  async createBill(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const year = Number(body.year ?? new Date().getUTCFullYear());
    if (!body.dueDate) throw AppError.badRequest('DUE_DATE_REQUIRED', 'The due date printed on the bill is required');
    return this.property.createBill(principal, {
      propertyId: id,
      year,
      installment: body.installment ? Number(body.installment) : 1,
      assessedAmount: Number(body.assessedAmount),
      dueDate: String(body.dueDate),
      documentId: body.documentId ? String(body.documentId) : undefined,
      notes: body.notes ? String(body.notes) : undefined,
    });
  }

  @Require('property:read')
  @Get('properties/summary')
  async summary(@CurrentPrincipal() principal: Principal, @Query('year') year?: string) {
    return this.property.summary(principal, year ? Number(year) : new Date().getUTCFullYear());
  }

  @Require('property:read')
  @Get('properties/inconsistencies')
  async inconsistencies(@CurrentPrincipal() principal: Principal) {
    return { items: await this.property.inconsistencies(principal) };
  }
}
