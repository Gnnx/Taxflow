import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { RiskService } from './risk.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';

@Controller('v1')
export class RiskController {
  constructor(private readonly risk: RiskService) {}

  @Require('risk:read')
  @Get('risk/signals')
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query('status') status?: string,
    @Query('severity') severity?: string,
    @Query('category') category?: string,
  ) {
    return { items: await this.risk.list(principal, { status, severity, category }) };
  }

  @Require('risk:read')
  @Get('risk/summary')
  async summary(@CurrentPrincipal() principal: Principal) {
    return this.risk.summary(principal);
  }

  @Require('risk:read')
  @Post('risk/scan')
  async scan(@CurrentPrincipal() principal: Principal) {
    return this.risk.scan(principal);
  }

  @Require('risk:acknowledge')
  @Post('risk/signals/:id/acknowledge')
  async acknowledge(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.risk.acknowledge(principal, id, body.note ? String(body.note) : undefined);
  }

  @Require('risk:acknowledge')
  @Post('risk/signals/:id/dismiss')
  async dismiss(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.risk.dismiss(principal, id, String(body.note ?? ''));
  }
}
