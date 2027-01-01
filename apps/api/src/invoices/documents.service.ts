import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { StorageService } from '../storage/storage.service';
import { AiClient, ExtractionResponse, ExtractedInvoice } from '../ai/ai.client';
import { AuditService } from '../audit/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { PeriodsService } from '../core/periods.service';
import { AppError } from '../common/errors';
import { round2, toAmount } from '../common/money';
import { Principal } from '../rbac/request-context';
import { accountByCode } from './chart-of-accounts';

export interface ValidationIssue {
  code: string;
  severity: 'ERROR' | 'WARNING' | 'INFO';
  message: string;
  field?: string;
}

export interface DocumentRow {
  id: string;
  tenant_id: string;
  kind: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  storage_key: string;
  status: string;
  uploaded_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  rejection_reason: string | null;
  created_at: string;
}

const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/tiff']);
const MAX_BYTES = 20 * 1024 * 1024;

function normaliseSupplier(name: string | null | undefined): string {
  return (name ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function sniffMime(buffer: Buffer): string | null {
  if (buffer.length < 4) return null;
  if (buffer.subarray(0, 4).toString('latin1') === '%PDF') return 'application/pdf';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.subarray(0, 4).toString('hex').startsWith('49492a00') || buffer.subarray(0, 4).toString('hex').startsWith('4d4d002a')) {
    return 'image/tiff';
  }
  return null;
}

@Injectable()
export class DocumentsService implements OnModuleInit {
  private readonly logger = new Logger('Documents');

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly ai: AiClient,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly periods: PeriodsService,
  ) {}

  onModuleInit(): void {
    this.jobs.register('document.extract', async (payload) => {
      await this.runExtraction(String(payload.documentId));
    });
  }

  /* --------------------------------------------------------------- upload -- */

  async upload(
    principal: Principal,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
    meta: { kind?: string; direction?: 'INCOME' | 'EXPENSE' },
  ) {
    if (!file?.buffer?.length) throw AppError.badRequest('FILE_REQUIRED', 'Attach a PDF, JPG, PNG or TIFF file');
    if (file.size > MAX_BYTES) throw AppError.unprocessable('FILE_TOO_LARGE', 'Files must be 20 MB or smaller');

    const sniffed = sniffMime(file.buffer);
    if (!sniffed || !ALLOWED_MIME.has(sniffed)) {
      throw AppError.unprocessable('FILE_TYPE_UNSUPPORTED', 'Only PDF, JPG, PNG and TIFF documents are accepted');
    }
    if (file.mimetype && !ALLOWED_MIME.has(file.mimetype)) {
      throw AppError.unprocessable('FILE_TYPE_MISMATCH', 'The declared file type does not match the file contents');
    }

    const stored = await this.storage.put(principal.tenantId, file.originalname, file.buffer);

    const document = await this.db.one<DocumentRow>(
      `insert into documents (tenant_id, kind, filename, mime_type, size_bytes, sha256, storage_key, status, uploaded_by)
       values ($1,$2,$3,$4,$5,$6,$7,'RECEIVED',$8) returning *`,
      [
        principal.tenantId,
        meta.kind ?? 'INVOICE',
        file.originalname.slice(0, 255),
        sniffed,
        file.size,
        stored.sha256,
        stored.key,
        principal.userId,
      ],
    );

    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'document.uploaded',
      entityType: 'document',
      entityId: document!.id,
      after: { filename: document!.filename, sha256: stored.sha256, size: file.size },
      ip: principal.ip,
      requestId: principal.requestId,
    });

    await this.jobs.enqueue('document.extract', { documentId: document!.id, direction: meta.direction ?? 'EXPENSE' });

    return { id: document!.id, status: document!.status, sha256: stored.sha256 };
  }

  /* ------------------------------------------------------------ extraction -- */

  async runExtraction(documentId: string): Promise<void> {
    const document = await this.db.one<DocumentRow>('select * from documents where id = $1', [documentId]);
    if (!document) throw new Error(`Document ${documentId} disappeared before extraction`);

    await this.db.query(`update documents set status = 'EXTRACTING', updated_at = now() where id = $1`, [documentId]);

    const buffer = await this.storage.read(document.storage_key);
    const extraction = await this.ai.extractInvoice({
      tenantId: document.tenant_id,
      filename: document.filename,
      mimeType: document.mime_type,
      contentBase64: buffer.toString('base64'),
    });

    if (!extraction) {
      await this.db.query(
        `update documents set status = 'NEEDS_REVIEW', updated_at = now() where id = $1`,
        [documentId],
      );
      await this.db.query(
        `insert into extractions (document_id, model, provider, confidence, payload, validations, warnings, raw_text, duration_ms)
         values ($1,'unavailable','none',0,$2,$3,$4,'',0)`,
        [
          documentId,
          JSON.stringify({ fields: null, reason: 'AI service unavailable' }),
          JSON.stringify([
            {
              code: 'EXTRACTION_UNAVAILABLE',
              severity: 'WARNING',
              message: 'Automatic reading is unavailable right now. Enter the invoice details manually to continue.',
            },
          ]),
          JSON.stringify(['Extraction service unreachable — manual entry required.']),
        ],
      );
      this.logger.warn(`Extraction unavailable for document ${documentId}`);
      return;
    }

    const issues = this.validate(extraction, document.kind);
    const duplicates = await this.findDuplicates(document.tenant_id, documentId, extraction.fields);
    if (duplicates.length) {
      issues.push({
        code: 'DUPLICATE_SUSPECT',
        severity: 'ERROR',
        field: 'invoiceNumber',
        message: `This looks like a duplicate of ${duplicates[0].filename} (${duplicates[0].matchedOn}).`,
      });
    }

    await this.db.query(
      `insert into extractions (document_id, model, provider, confidence, payload, validations, warnings, raw_text, duration_ms)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        documentId,
        extraction.model,
        extraction.provider,
        extraction.confidence,
        JSON.stringify({ fields: extraction.fields, evidence: extraction.evidence, duplicates }),
        JSON.stringify(issues),
        JSON.stringify(extraction.warnings),
        extraction.rawText?.slice(0, 20_000) ?? '',
        extraction.durationMs,
      ],
    );

    await this.db.query(`update documents set status = 'NEEDS_REVIEW', updated_at = now() where id = $1`, [documentId]);
  }

  /** Deterministic business validation — independent of the model's opinion. */
  validate(extraction: ExtractionResponse, kind: string): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    const f = extraction.fields;

    if (!f) {
      issues.push({ code: 'NO_FIELDS', severity: 'ERROR', message: 'No fields could be read from this document' });
      return issues;
    }

    if (f.subtotal !== null && f.vatAmount !== null && f.total !== null) {
      const expected = round2(f.subtotal + f.vatAmount);
      if (Math.abs(expected - f.total) > 0.02) {
        issues.push({
          code: 'TOTAL_MISMATCH',
          severity: 'ERROR',
          field: 'total',
          message: `Net + VAT (${expected.toFixed(2)}) does not equal the stated total (${f.total.toFixed(2)}).`,
        });
      }
    }

    const lineNet = round2(f.lineItems.reduce((a, li) => a + li.netAmount, 0));
    if (f.lineItems.length && f.subtotal !== null && Math.abs(lineNet - f.subtotal) > 0.02) {
      issues.push({
        code: 'LINE_SUM_MISMATCH',
        severity: 'WARNING',
        field: 'subtotal',
        message: `Line items add up to ${lineNet.toFixed(2)} but the stated net is ${f.subtotal.toFixed(2)}.`,
      });
    }

    for (const [i, line] of f.lineItems.entries()) {
      if (line.vatRate > 0) {
        const expected = round2(line.netAmount * line.vatRate);
        if (Math.abs(expected - line.vatAmount) > 0.05) {
          issues.push({
            code: 'LINE_VAT_MISMATCH',
            severity: 'WARNING',
            field: `lineItems[${i}].vatAmount`,
            message: `Line ${i + 1}: VAT at ${(line.vatRate * 100).toFixed(0)}% should be ${expected.toFixed(2)}, found ${line.vatAmount.toFixed(2)}.`,
          });
        }
      }
    }

    if (!f.invoiceNumber) {
      issues.push({ code: 'MISSING_INVOICE_NUMBER', severity: 'WARNING', field: 'invoiceNumber', message: 'No invoice number was found.' });
    }
    if (!f.issueDate) {
      issues.push({ code: 'MISSING_DATE', severity: 'ERROR', field: 'issueDate', message: 'The invoice date is missing.' });
    } else if (new Date(f.issueDate) > new Date()) {
      issues.push({ code: 'FUTURE_DATE', severity: 'ERROR', field: 'issueDate', message: 'The invoice date is in the future.' });
    }
    if (!f.supplier.name) {
      issues.push({ code: 'MISSING_SUPPLIER', severity: 'WARNING', field: 'supplier.name', message: 'The supplier name is missing.' });
    }
    if (f.supplier.vatNumber && !/^[A-Z0-9]{8,14}$/i.test(f.supplier.vatNumber.replace(/\s/g, ''))) {
      issues.push({
        code: 'VAT_NUMBER_FORMAT',
        severity: 'WARNING',
        field: 'supplier.vatNumber',
        message: 'The supplier VAT number does not match the expected national format.',
      });
    }
    if (f.currency && f.currency !== 'EUR') {
      issues.push({
        code: 'CURRENCY_UNSUPPORTED',
        severity: 'WARNING',
        field: 'currency',
        message: `The document is in ${f.currency}. Amounts are recorded in EUR after conversion at an auditable rate.`,
      });
    }
    if (extraction.confidence < 0.75) {
      issues.push({
        code: 'LOW_CONFIDENCE',
        severity: 'WARNING',
        message: `Extraction confidence is ${(extraction.confidence * 100).toFixed(0)}%. Check every field before approving.`,
      });
    }
    if (kind === 'INVOICE' && f.total === null) {
      issues.push({ code: 'MISSING_TOTAL', severity: 'ERROR', field: 'total', message: 'The invoice total could not be determined.' });
    }

    return issues;
  }

  /* ------------------------------------------------------------ duplicates -- */

  async findDuplicates(
    tenantId: string,
    documentId: string,
    fields: ExtractedInvoice,
  ): Promise<{ documentId: string; filename: string; matchedOn: string; similarity: number }[]> {
    if (!fields) return [];
    const supplier = normaliseSupplier(fields.supplier?.name);
    const total = fields.total ?? 0;
    const issueDate = fields.issueDate ?? null;

    const candidates = await this.db.query<{ id: string; filename: string; status: string; payload: Record<string, unknown>; occurred_on: string | null; net: string | null; total: string | null; supplier: string | null; invoice_number: string | null }>(
      `select d.id, d.filename, d.status, e.payload, null::date as occurred_on, null::numeric as net, null::numeric as total, null::text as supplier, null::text as invoice_number
         from documents d
         join lateral (select payload from extractions where document_id = d.id order by created_at desc limit 1) e on true
        where d.tenant_id = $1 and d.id <> $2 and d.status in ('NEEDS_REVIEW','APPROVED')
        limit 400`,
      [tenantId, documentId],
    );

    const approved = await this.db.query<{ document_id: string; filename: string; occurred_on: string; net_amount: string; vat_amount: string; counterparty: string | null; invoice_number: string | null }>(
      `select l.document_id, d.filename, l.occurred_on, l.net_amount, l.vat_amount, l.counterparty, l.invoice_number
         from ledger_entries l join documents d on d.id = l.document_id
        where l.tenant_id = $1 and l.document_id is not null and l.document_id <> $2
        limit 400`,
      [tenantId, documentId],
    );

    const matches: { documentId: string; filename: string; matchedOn: string; similarity: number }[] = [];

    for (const row of candidates) {
      const payload = row.payload as { fields?: ExtractedInvoice };
      const other = payload?.fields;
      if (!other) continue;
      const similarity = this.similarity(fields, other, supplier, total, issueDate);
      if (similarity >= 0.9) {
        matches.push({
          documentId: row.id,
          filename: row.filename,
          matchedOn: `same supplier and ${other.invoiceNumber ?? 'number'} for €${(other.total ?? 0).toFixed(2)}`,
          similarity,
        });
      }
    }

    for (const row of approved) {
      const otherTotal = round2(toAmount(row.net_amount) + toAmount(row.vat_amount));
      const sameSupplier = normaliseSupplier(row.counterparty) === supplier && supplier.length > 2;
      const sameNumber = Boolean(row.invoice_number) && row.invoice_number === fields.invoiceNumber;
      const sameAmount = Math.abs(otherTotal - total) <= Math.max(0.02, total * 0.01);
      const closeDate = issueDate && row.occurred_on ? Math.abs(new Date(row.occurred_on).getTime() - new Date(issueDate).getTime()) <= 7 * 864e5 : false;
      if ((sameNumber && sameSupplier) || (sameSupplier && sameAmount && closeDate)) {
        matches.push({
          documentId: row.document_id,
          filename: row.filename,
          matchedOn: `approved entry €${otherTotal.toFixed(2)} on ${row.occurred_on}`,
          similarity: sameNumber ? 1 : 0.92,
        });
      }
    }

    return matches.sort((a, b) => b.similarity - a.similarity).slice(0, 5);
  }

  private similarity(
    a: ExtractedInvoice,
    b: ExtractedInvoice,
    supplier: string,
    total: number,
    issueDate: string | null,
  ): number {
    let score = 0;
    if (a.invoiceNumber && b.invoiceNumber && a.invoiceNumber === b.invoiceNumber) score += 0.5;
    if (normaliseSupplier(b.supplier?.name) === supplier && supplier.length > 2) score += 0.25;
    const bTotal = b.total ?? 0;
    if (total > 0 && Math.abs(bTotal - total) <= Math.max(0.02, total * 0.01)) score += 0.15;
    if (issueDate && b.issueDate && Math.abs(new Date(b.issueDate).getTime() - new Date(issueDate).getTime()) <= 7 * 864e5) score += 0.1;
    return score;
  }

  /* --------------------------------------------------------------- review -- */

  async detail(principal: Principal, id: string) {
    const document = await this.db.one<DocumentRow>('select * from documents where id = $1 and tenant_id = $2', [id, principal.tenantId]);
    if (!document) throw AppError.notFound('DOCUMENT_NOT_FOUND', 'Document not found');

    const extraction = await this.db.one<{
      id: string;
      model: string;
      provider: string;
      confidence: string;
      payload: { fields: ExtractedInvoice | null; evidence?: unknown[]; duplicates?: unknown[] };
      validations: ValidationIssue[];
      warnings: string[];
      raw_text: string;
      created_at: string;
    }>(
      `select id, model, provider, confidence, payload, validations, warnings, raw_text, created_at
         from extractions where document_id = $1 order by created_at desc limit 1`,
      [id],
    );

    const ledger = await this.db.one<Record<string, unknown>>(
      'select * from ledger_entries where document_id = $1 limit 1',
      [id],
    );

    const liveDuplicates =
      extraction?.payload?.fields && document.status !== 'APPROVED'
        ? await this.findDuplicates(principal.tenantId, id, extraction.payload.fields)
        : [];

    return {
      id: document.id,
      filename: document.filename,
      mimeType: document.mime_type,
      sizeBytes: document.size_bytes,
      kind: document.kind,
      status: document.status,
      sha256: document.sha256,
      uploadedAt: document.created_at,
      approvedAt: document.approved_at,
      rejectionReason: document.rejection_reason,
      extraction: extraction
        ? {
            id: extraction.id,
            model: extraction.model,
            provider: extraction.provider,
            confidence: Number(extraction.confidence),
            fields: extraction.payload?.fields ?? null,
            evidence: extraction.payload?.evidence ?? [],
            validations: extraction.validations ?? [],
            warnings: extraction.warnings ?? [],
            createdAt: extraction.created_at,
          }
        : null,
      duplicates: liveDuplicates,
      ledgerEntry: ledger,
    };
  }

  async list(
    principal: Principal,
    filters: { status?: string; kind?: string; limit?: number; search?: string } = {},
  ) {
    const values: unknown[] = [principal.tenantId];
    const where: string[] = ['d.tenant_id = $1'];
    if (filters.status) {
      values.push(filters.status);
      where.push(`d.status = $${values.length}`);
    }
    if (filters.kind) {
      values.push(filters.kind);
      where.push(`d.kind = $${values.length}`);
    }
    if (filters.search) {
      values.push(`%${filters.search.toLowerCase()}%`);
      where.push(`(lower(d.filename) like $${values.length} or lower(e.payload->'fields'->'supplier'->>'name') like $${values.length})`);
    }
    values.push(Math.min(filters.limit ?? 100, 200));

    const rows = await this.db.query<Record<string, unknown>>(
      `select d.id, d.filename, d.kind, d.status, d.size_bytes, d.created_at, d.approved_at,
              e.confidence, e.payload->'fields' as fields
         from documents d
         left join lateral (select * from extractions where document_id = d.id order by created_at desc limit 1) e on true
        where ${where.join(' and ')}
        order by d.created_at desc limit $${values.length}`,
      values,
    );

    return rows.map((r) => {
      const fields = (r.fields ?? {}) as ExtractedInvoice;
      return {
        id: r.id,
        filename: r.filename,
        kind: r.kind,
        status: r.status,
        sizeBytes: r.size_bytes,
        uploadedAt: r.created_at,
        approvedAt: r.approved_at,
        confidence: r.confidence === null ? null : Number(r.confidence),
        supplier: fields.supplier?.name ?? null,
        invoiceNumber: fields.invoiceNumber ?? null,
        issueDate: fields.issueDate ?? null,
        total: fields.total ?? null,
        vatAmount: fields.vatAmount ?? null,
        currency: fields.currency ?? 'EUR',
        category: fields.suggestedCategoryLabel ?? null,
      };
    });
  }

  async review(principal: Principal, id: string, corrections: Partial<ExtractedInvoice> & { accountCode?: string }) {
    const document = await this.db.one<DocumentRow>('select * from documents where id = $1 and tenant_id = $2', [id, principal.tenantId]);
    if (!document) throw AppError.notFound('DOCUMENT_NOT_FOUND', 'Document not found');
    if (document.status === 'APPROVED') throw AppError.conflict('DOCUMENT_APPROVED', 'Approved documents cannot be edited');

    const latest = await this.db.one<{ payload: { fields: ExtractedInvoice | null; evidence?: unknown[] }; confidence: string }>(
      `select payload, confidence from extractions where document_id = $1 order by created_at desc limit 1`,
      [id],
    );
    const current = latest?.payload?.fields ?? null;

    const merged: ExtractedInvoice = {
      ...(current ?? {
        documentType: 'INVOICE',
        invoiceNumber: null,
        issueDate: null,
        dueDate: null,
        supplier: { name: null, vatNumber: null, address: null },
        customer: { name: null, vatNumber: null },
        currency: 'EUR',
        lineItems: [],
        subtotal: null,
        vatAmount: null,
        total: null,
        vatRate: null,
        paymentMethod: null,
        iban: null,
        suggestedCategory: null,
        suggestedCategoryLabel: null,
      }),
      ...corrections,
    } as ExtractedInvoice;

    await this.db.query(
      `insert into extractions (document_id, model, provider, confidence, payload, validations, warnings, raw_text)
       values ($1,'human-correction','manual',1,$2,$3,'[]','')`,
      [
        id,
        JSON.stringify({ fields: merged, evidence: latest?.payload?.evidence ?? [] }),
        JSON.stringify([
          {
            code: 'HUMAN_CORRECTED',
            severity: 'INFO',
            message: `Details corrected manually by ${principal.email}.`,
          },
        ]),
      ],
    );

    await this.db.query(`update documents set status = 'NEEDS_REVIEW', updated_at = now() where id = $1`, [id]);
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'document.corrected',
      entityType: 'document',
      entityId: id,
      before: current,
      after: merged,
      ip: principal.ip,
      requestId: principal.requestId,
    });

    return this.detail(principal, id);
  }

  /* -------------------------------------------------------------- approve -- */

  async approve(principal: Principal, id: string, options: { direction?: 'INCOME' | 'EXPENSE'; accountCode?: string; acknowledgeDuplicate?: boolean } = {}) {
    return this.db.tx(async () => {
      const document = await this.db.one<DocumentRow>('select * from documents where id = $1 and tenant_id = $2', [id, principal.tenantId]);
      if (!document) throw AppError.notFound('DOCUMENT_NOT_FOUND', 'Document not found');
      if (document.status === 'APPROVED') throw AppError.conflict('DOCUMENT_APPROVED', 'This document is already approved');

      const latest = await this.db.one<{ payload: { fields: ExtractedInvoice | null }; validations: ValidationIssue[] }>(
        `select payload, validations from extractions where document_id = $1 order by created_at desc limit 1`,
        [id],
      );
      const fields = latest?.payload?.fields;
      if (!fields) {
        throw AppError.unprocessable('NO_EXTRACTED_FIELDS', 'There are no details to approve — enter them first');
      }

      const issues = latest?.validations ?? [];
      const blocking = issues.filter((i) => i.severity === 'ERROR' && i.code !== 'DUPLICATE_SUSPECT');
      if (blocking.length) {
        throw AppError.unprocessable(
          'VALIDATION_BLOCKED',
          `Resolve these issues before approving: ${blocking.map((b) => b.message).join(' ')}`,
          { issues: blocking },
        );
      }

      const duplicates = await this.findDuplicates(principal.tenantId, id, fields);
      if (duplicates.length && !options.acknowledgeDuplicate) {
        throw AppError.conflict(
          'DUPLICATE_SUSPECT',
          `This document appears to duplicate ${duplicates[0].filename}. Confirm to approve anyway.`,
          { duplicates },
        );
      }

      const direction = options.direction ?? (document.kind === 'INVOICE' ? 'EXPENSE' : 'EXPENSE');
      const accountCode =
        options.accountCode ??
        fields.suggestedCategory ??
        (direction === 'INCOME' ? '4020' : '5110');
      const account = accountByCode(accountCode);
      const net = round2(fields.subtotal ?? Math.max(0, (fields.total ?? 0) - (fields.vatAmount ?? 0)));
      const vat = round2(fields.vatAmount ?? 0);
      const rate = fields.vatRate ?? (net > 0 ? vat / net : 0);
      const vatCategory: 'STANDARD' | 'REDUCED' | 'ZERO' | 'EXEMPT' =
        rate >= 0.175 ? 'STANDARD' : rate >= 0.07 ? 'REDUCED' : vat > 0 ? 'STANDARD' : 'ZERO';
      const occurredOn = fields.issueDate ?? new Date().toISOString().slice(0, 10);
      const period = this.periods.monthRange(occurredOn, occurredOn);
      const fiscalPeriod = await this.periods.ensure(principal.tenantId, period.year, period.month);

      const entry = await this.db.one<{ id: string }>(
        `insert into ledger_entries
          (tenant_id, document_id, fiscal_period_id, direction, account_code, account_label, description,
           counterparty, counterparty_vat, counterparty_normalized, invoice_number, net_amount, vat_amount,
           vat_rate, vat_category, deductible, currency, occurred_on, source, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'AI_EXTRACTION',$19) returning id`,
        [
          principal.tenantId,
          id,
          fiscalPeriod.id,
          direction,
          accountCode,
          account?.label ?? 'Uncategorised',
          fields.lineItems?.[0]?.description ?? `Document ${fields.invoiceNumber ?? ''}`.trim(),
          fields.supplier?.name ?? null,
          fields.supplier?.vatNumber ?? null,
          normaliseSupplier(fields.supplier?.name),
          fields.invoiceNumber ?? null,
          net,
          vat,
          rate,
          vatCategory,
          account ? account.vatDeductible : true,
          fields.currency ?? 'EUR',
          occurredOn,
          principal.userId,
        ],
      );

      await this.db.query(
        `update documents set status = 'APPROVED', approved_by = $2, approved_at = now(), updated_at = now() where id = $1`,
        [id, principal.userId],
      );

      await this.audit.record({
        tenantId: principal.tenantId,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'document.approved',
        entityType: 'document',
        entityId: id,
        before: { status: document.status },
        after: {
          status: 'APPROVED',
          ledgerEntryId: entry!.id,
          net,
          vat,
          direction,
          accountCode,
          duplicateAcknowledged: duplicates.length > 0,
        },
        ip: principal.ip,
        requestId: principal.requestId,
      });

      return { id, status: 'APPROVED', ledgerEntryId: entry!.id, net, vat, total: round2(net + vat), direction, accountCode };
    });
  }

  async reject(principal: Principal, id: string, reason: string) {
    if (!reason?.trim()) throw AppError.badRequest('REASON_REQUIRED', 'A reason is required to reject a document');
    const document = await this.db.one<DocumentRow>('select * from documents where id = $1 and tenant_id = $2', [id, principal.tenantId]);
    if (!document) throw AppError.notFound('DOCUMENT_NOT_FOUND', 'Document not found');
    if (document.status === 'APPROVED') throw AppError.conflict('DOCUMENT_APPROVED', 'Approved documents cannot be rejected');

    await this.db.query(`update documents set status = 'REJECTED', rejection_reason = $2, updated_at = now() where id = $1`, [
      id,
      reason.slice(0, 500),
    ]);
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      actorEmail: principal.email,
      action: 'document.rejected',
      entityType: 'document',
      entityId: id,
      after: { reason },
      ip: principal.ip,
      requestId: principal.requestId,
    });
    return { id, status: 'REJECTED' };
  }

  /* --------------------------------------------------------------- delete -- */

  /**
   * Delete a document the organisation uploaded by mistake.
   *
   * A mis-upload is usually still in review, so the common case is a plain
   * delete: the row, its extractions and the stored file. But people also approve
   * the wrong invoice, so an approved document can be deleted too — with one
   * explicit acknowledgement, because that also removes the ledger entry it
   * posted and changes the tax position. Two things refuse instead of guessing:
   * a period already filed in a declaration (amend the declaration first, so a
   * filed period never changes under the tax authority's feet) and a document
   * another record depends on (a payment confirmation, a property bill, an income
   * source, a deduction claim).
   */
  async remove(principal: Principal, id: string, options: { acknowledgeApproved?: boolean } = {}) {
    const document = await this.db.one<DocumentRow>('select * from documents where id = $1 and tenant_id = $2', [id, principal.tenantId]);
    if (!document) throw AppError.notFound('DOCUMENT_NOT_FOUND', 'Document not found');

    const entry = await this.db.one<{
      id: string;
      occurred_on: string;
      net_amount: string;
      vat_amount: string;
      direction: string;
      account_code: string;
    }>(
      `select id, occurred_on, net_amount, vat_amount, direction, account_code
         from ledger_entries where document_id = $1 limit 1`,
      [id],
    );

    // Drivers differ on DATE types (string, Date); the books speak in plain dates.
    const rawDate: unknown = entry?.occurred_on;
    const entryDate = entry ? (rawDate instanceof Date ? rawDate.toISOString() : String(rawDate)).slice(0, 10) : null;

    if (entry && !options.acknowledgeApproved) {
      throw AppError.conflict(
        'DOCUMENT_APPROVED',
        'This document is already posted to the ledger. Deleting it also removes that ledger entry and recalculates the tax position — confirm to continue.',
      );
    }

    if (entry) {
      const filed = await this.db.one<{ period_start: string; period_end: string; status: string }>(
        `select period_start, period_end, status from declarations
          where tenant_id = $1 and status in ('SUBMITTED','ACCEPTED')
            and period_start <= $2 and period_end >= $2
          order by period_start desc limit 1`,
        [principal.tenantId, entryDate],
      );
      if (filed) {
        throw AppError.conflict(
          'DECLARATION_FILED',
          `The period ${filed.period_start} – ${filed.period_end} is already filed (${filed.status}). Amend or withdraw that declaration before deleting this document, so a filed period never changes silently.`,
        );
      }
    }

    // Records that point at the document without a cascade: deleting it would
    // break them, so say what depends on it instead of failing on a constraint.
    const dependencies = await this.db.query<{ kind: string; count: string }>(
      `select 'payment' as kind, count(*) as count from payments where confirmation_document_id = $1
       union all select 'property bill', count(*) from property_tax_bills where document_id = $1
       union all select 'income source', count(*) from income_sources where document_id = $1
       union all select 'deduction claim', count(*) from deduction_claims where evidence_document_id = $1`,
      [id],
    );
    const used = dependencies.filter((row) => Number(row.count) > 0).map((row) => `${row.count} ${row.kind}(s)`);
    if (used.length) {
      throw AppError.conflict(
        'DOCUMENT_IN_USE',
        `This document is referenced by ${used.join(', ')}. Remove or replace that link first.`,
      );
    }

    await this.db.tx(async () => {
      await this.db.query('delete from ledger_entries where document_id = $1', [id]);
      // Extractions cascade from documents.
      await this.db.query('delete from documents where id = $1', [id]);

      await this.audit.record({
        tenantId: principal.tenantId,
        actorId: principal.userId,
        actorEmail: principal.email,
        action: 'document.deleted',
        entityType: 'document',
        entityId: id,
        before: {
          filename: document.filename,
          status: document.status,
          sha256: document.sha256,
          size: document.size_bytes,
          kind: document.kind,
          approvedAt: document.approved_at,
        },
        after: {
          ledgerEntryRemoved: entry
            ? {
                id: entry.id,
                occurredOn: entryDate,
                direction: entry.direction,
                accountCode: entry.account_code,
                net: Number(entry.net_amount),
                vat: Number(entry.vat_amount),
              }
            : null,
        },
        ip: principal.ip,
        requestId: principal.requestId,
      });
    });

    // Files live outside the transaction; if this fails the row is already gone
    // and the file is unreachable, so the outcome is reported rather than hidden.
    const fileRemoved = await this.storage.remove(document.storage_key);

    return {
      id,
      deleted: true,
      filename: document.filename,
      status: document.status,
      ledgerEntriesRemoved: entry ? 1 : 0,
      taxPositionChanged: Boolean(entry),
      fileRemoved,
    };
  }

  async reextract(principal: Principal, id: string) {
    const document = await this.db.one<DocumentRow>('select * from documents where id = $1 and tenant_id = $2', [id, principal.tenantId]);
    if (!document) throw AppError.notFound('DOCUMENT_NOT_FOUND', 'Document not found');
    if (document.status === 'APPROVED') throw AppError.conflict('DOCUMENT_APPROVED', 'Approved documents cannot be re-read');
    await this.jobs.enqueue('document.extract', { documentId: id });
    return { id, status: 'EXTRACTING' };
  }

  async file(principal: Principal, id: string) {
    const document = await this.db.one<DocumentRow>('select * from documents where id = $1 and tenant_id = $2', [id, principal.tenantId]);
    if (!document) throw AppError.notFound('DOCUMENT_NOT_FOUND', 'Document not found');
    const buffer = await this.storage.read(document.storage_key);
    return { buffer, mimeType: document.mime_type, filename: document.filename };
  }

  async stats(principal: Principal) {
    const row = await this.db.one<Record<string, string>>(
      `select
         count(*) filter (where status = 'NEEDS_REVIEW') as needs_review,
         count(*) filter (where status = 'APPROVED') as approved,
         count(*) filter (where status = 'REJECTED') as rejected,
         count(*) filter (where status in ('RECEIVED','EXTRACTING')) as processing,
         count(*) as total
       from documents where tenant_id = $1`,
      [principal.tenantId],
    );
    const signals = await this.db.scalar<string>(
      `select count(*) from risk_signals where tenant_id = $1 and status = 'OPEN' and category = 'INVOICE'`,
      [principal.tenantId],
    );
    return {
      needsReview: Number(row?.needs_review ?? 0),
      approved: Number(row?.approved ?? 0),
      rejected: Number(row?.rejected ?? 0),
      processing: Number(row?.processing ?? 0),
      total: Number(row?.total ?? 0),
      invoiceSignals: Number(signals ?? 0),
    };
  }

  async ledger(principal: Principal, limit = 100) {
    const rows = await this.db.query(
      `select id, document_id, direction, account_code, account_label, counterparty, invoice_number,
              net_amount, vat_amount, vat_rate, vat_category, deductible, occurred_on, source
         from ledger_entries where tenant_id = $1 order by occurred_on desc, created_at desc limit $2`,
      [principal.tenantId, Math.min(limit, 500)],
    );
    return rows.map((r) => ({
      ...r,
      net_amount: toAmount((r as Record<string, unknown>).net_amount),
      vat_amount: toAmount((r as Record<string, unknown>).vat_amount),
    }));
  }
}
