import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ReportsService } from './reports.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AiClient } from '../ai/ai.client';

@Controller('v1')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly ai: AiClient,
  ) {}

  @Get('reports/dashboard')
  async dashboard(
    @CurrentPrincipal() principal: Principal,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    return this.reports.dashboard(principal, year ? Number(year) : undefined, month ? Number(month) : undefined);
  }

  @Require('report:read')
  @Get('reports/catalog')
  catalog(@CurrentPrincipal() principal: Principal) {
    return { items: this.reports.catalog(principal.locale) };
  }

  @Require('report:read')
  @Post('reports/:code/generate')
  async generate(@CurrentPrincipal() principal: Principal, @Param('code') code: string, @Body() body: Record<string, unknown>) {
    return this.reports.generate(principal, code, {
      year: body.year ? Number(body.year) : undefined,
      month: body.month ? Number(body.month) : undefined,
      runId: body.runId ? String(body.runId) : undefined,
    });
  }

  @Require('report:export')
  @Post('reports/:code/export')
  async export(
    @CurrentPrincipal() principal: Principal,
    @Param('code') code: string,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    const report = await this.reports.generate(principal, code, {
      year: body.year ? Number(body.year) : undefined,
      month: body.month ? Number(body.month) : undefined,
    });
    const csv = this.reports.toCsv(report as { columns: string[]; rows: unknown[][] });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="taxflow-${code}.csv"`);
    res.send(csv);
  }

  @Get('health/dependencies')
  async health() {
    return { ai: await this.ai.health() };
  }
}
