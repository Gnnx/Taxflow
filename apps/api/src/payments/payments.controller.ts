import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AppError } from '../common/errors';

@Controller('v1')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Require('payment:read')
  @Get('obligations')
  async obligations(@CurrentPrincipal() principal: Principal, @Query('status') status?: string) {
    return { items: await this.payments.listObligations(principal, { status }) };
  }

  @Require('payment:instruct')
  @Post('obligations/:id/instruction')
  async instruct(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.payments.createInstruction(principal, id, body.amount ? Number(body.amount) : undefined);
  }

  @Require('payment:authorise')
  @Post('payment-instructions/:id/authorise')
  async authorise(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.payments.authoriseInstruction(principal, id);
  }

  @Require('payment:read')
  @Get('payment-instructions')
  async instructions(@CurrentPrincipal() principal: Principal) {
    return { items: await this.payments.listInstructions(principal) };
  }

  @Require('payment:reconcile')
  @Post('payments')
  async record(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw AppError.badRequest('AMOUNT_INVALID', 'A positive amount is required');
    if (!body.paidOn) throw AppError.badRequest('DATE_REQUIRED', 'paidOn is required');
    return this.payments.recordPayment(principal, {
      obligationId: body.obligationId ? String(body.obligationId) : undefined,
      paidOn: String(body.paidOn),
      amount,
      method: body.method ? String(body.method) : undefined,
      reference: body.reference ? String(body.reference) : undefined,
      providerRef: body.providerRef ? String(body.providerRef) : undefined,
      confirmationDocumentId: body.confirmationDocumentId ? String(body.confirmationDocumentId) : undefined,
    });
  }

  @Require('payment:reconcile')
  @Post('payments/:id/match')
  async match(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    if (!body.obligationId) throw AppError.badRequest('OBLIGATION_REQUIRED', 'obligationId is required');
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw AppError.badRequest('AMOUNT_INVALID', 'A positive amount is required');
    return this.payments.manualMatch(principal, id, String(body.obligationId), amount);
  }

  @Require('payment:read')
  @Get('payments')
  async list(@CurrentPrincipal() principal: Principal) {
    return { items: await this.payments.listPayments(principal) };
  }

  @Require('payment:read')
  @Get('payments/:id/receipt')
  async receipt(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.payments.receipt(principal, id);
  }
}
