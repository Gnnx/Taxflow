import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { PayrollService } from './payroll.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AppError } from '../common/errors';

@Controller('v1')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Require('employee:read')
  @Get('employees')
  async employees(@CurrentPrincipal() principal: Principal) {
    return { items: await this.payroll.listEmployees(principal) };
  }

  @Require('employee:manage')
  @Post('employees')
  async createEmployee(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    return this.payroll.createEmployee(principal, {
      fullName: String(body.fullName ?? ''),
      position: body.position ? String(body.position) : undefined,
      department: body.department ? String(body.department) : undefined,
      startDate: String(body.startDate ?? ''),
      grossSalary: Number(body.grossSalary),
      allowances: body.allowances ? Number(body.allowances) : undefined,
      personalId: body.personalId ? String(body.personalId) : undefined,
      bankAccount: body.bankAccount ? String(body.bankAccount) : undefined,
    });
  }

  @Require('payroll:run')
  @Get('payroll/runs')
  async runs(@CurrentPrincipal() principal: Principal) {
    return { items: await this.payroll.listRuns(principal) };
  }

  @Require('payroll:run')
  @Post('payroll/runs')
  async createRun(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    const year = Number(body.year);
    const month = Number(body.month);
    if (!Number.isInteger(year) || !Number.isInteger(month)) {
      throw AppError.badRequest('PERIOD_REQUIRED', 'year and month are required');
    }
    return this.payroll.createRun(principal, year, month);
  }

  @Require('payroll:run')
  @Get('payroll/runs/:id')
  async run(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.payroll.getRun(principal, id);
  }

  @Require('payroll:run')
  @Post('payroll/runs/:id/calculate')
  async calculate(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.payroll.calculate(principal, id);
  }

  @Require('payroll:approve')
  @Post('payroll/runs/:id/approve')
  async approve(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.payroll.approve(principal, id);
  }

  @Require('payroll:approve')
  @Post('payroll/runs/:id/post')
  async post(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.payroll.post(principal, id);
  }

  @Require('employee:read')
  @Get('payroll/inconsistencies')
  async inconsistencies(@CurrentPrincipal() principal: Principal) {
    return { items: await this.payroll.inconsistencies(principal) };
  }
}
