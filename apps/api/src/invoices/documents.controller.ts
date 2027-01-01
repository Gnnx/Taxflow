import { Body, Controller, Delete, Get, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { DocumentsService } from './documents.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';
import { AppError } from '../common/errors';
import { CHART_OF_ACCOUNTS } from './chart-of-accounts';

@Controller('v1')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Require('document:upload')
  @Post('documents')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async upload(
    @CurrentPrincipal() principal: Principal,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: Record<string, string>,
  ) {
    if (!file) throw AppError.badRequest('FILE_REQUIRED', 'Attach a file under the "file" field');
    return this.documents.upload(principal, file, {
      kind: body.kind,
      direction: body.direction === 'INCOME' ? 'INCOME' : 'EXPENSE',
    });
  }

  @Require('document:read')
  @Get('documents')
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    return {
      items: await this.documents.list(principal, {
        status,
        kind,
        search,
        limit: limit ? Number(limit) : undefined,
      }),
    };
  }

  @Require('document:read')
  @Get('documents/stats')
  async stats(@CurrentPrincipal() principal: Principal) {
    return this.documents.stats(principal);
  }

  @Require('document:read')
  @Get('documents/:id')
  async detail(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.documents.detail(principal, id);
  }

  @Require('document:read')
  @Get('documents/:id/file')
  async file(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Res() res: Response) {
    const file = await this.documents.file(principal, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(file.filename)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.buffer);
  }

  @Require('document:upload')
  @Post('documents/:id/review')
  async review(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.documents.review(principal, id, body as never);
  }

  @Require('document:approve')
  @Post('documents/:id/approve')
  async approve(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.documents.approve(principal, id, {
      direction: body.direction === 'INCOME' ? 'INCOME' : body.direction === 'EXPENSE' ? 'EXPENSE' : undefined,
      accountCode: body.accountCode ? String(body.accountCode) : undefined,
      acknowledgeDuplicate: Boolean(body.acknowledgeDuplicate),
    });
  }

  @Require('document:reject')
  @Post('documents/:id/reject')
  async reject(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.documents.reject(principal, id, String(body.reason ?? ''));
  }

  /**
   * Delete a document uploaded by mistake. An approved document needs the extra
   * acknowledgement because its ledger entry goes with it; the service refuses
   * outright when the period is already filed in a declaration.
   */
  @Require('document:delete')
  @Delete('documents/:id')
  async remove(@CurrentPrincipal() principal: Principal, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.documents.remove(principal, id, { acknowledgeApproved: Boolean(body?.acknowledgeApproved) });
  }

  @Require('document:upload')
  @Post('documents/:id/reextract')
  async reextract(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.documents.reextract(principal, id);
  }

  @Require('ledger:read')
  @Get('ledger')
  async ledger(@CurrentPrincipal() principal: Principal, @Query('limit') limit?: string) {
    return { items: await this.documents.ledger(principal, limit ? Number(limit) : undefined) };
  }

  @Get('accounts')
  accounts() {
    return { items: CHART_OF_ACCOUNTS };
  }
}
