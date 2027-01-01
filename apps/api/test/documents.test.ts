import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { MIGRATIONS } from '../src/db/migrations';
import { AuditService } from '../src/audit/audit.service';
import { DocumentsService } from '../src/invoices/documents.service';
import { StorageService } from '../src/storage/storage.service';
import { ROLE_PERMISSIONS } from '../src/rbac/permissions';
import type { ConfigService } from '../src/config/config.service';
import type { DatabaseService } from '../src/db/database.service';
import type { Principal } from '../src/rbac/request-context';

/**
 * Deleting a document uploaded by mistake. The interesting cases are not the
 * happy path — they are an approved document (its ledger entry goes with it, the
 * tax position moves) and the two situations where guessing would corrupt the
 * books: a period that is already declared, and a document that another record
 * depends on.
 */
describe('deleting a document', () => {
  let db: PGlite;
  let database: DatabaseService;
  let documents: DocumentsService;
  let storage: StorageService;
  let root: string;

  const TENANT = '33333333-3333-4333-8333-333333333333';
  const OTHER_TENANT = '44444444-4444-4444-8444-444444444444';
  const USER = '55555555-5555-4555-8555-555555555555';

  const principal: Principal = {
    userId: USER,
    email: 'arta@arta-retail.example',
    fullName: 'Arta Krasniqi',
    sessionId: 'session-1',
    tenantId: TENANT,
    tenantType: 'BUSINESS',
    tenantName: 'Arta Retail SH.P.K.',
    role: 'BUSINESS_OWNER',
    permissions: ['document:read', 'document:upload', 'document:approve', 'document:delete'],
    locale: 'sq',
    mustChangePassword: false,
    isImpersonation: false,
    ip: '127.0.0.1',
    userAgent: 'test',
    requestId: 'req-1',
  };

  beforeEach(async () => {
    db = await PGlite.create();
    for (const migration of MIGRATIONS) await db.exec(migration.sql);

    const adapter = {
      query: async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows ?? [],
      one: async (sql: string, params: unknown[] = []) => ((await db.query(sql, params)).rows ?? [])[0] ?? null,
      scalar: async (sql: string, params: unknown[] = []) => {
        const rows = ((await db.query(sql, params)).rows ?? []) as Record<string, unknown>[];
        return rows[0] ? Number(Object.values(rows[0])[0]) : null;
      },
      exec: (sql: string) => db.exec(sql),
      tx: async <T>(fn: (client: unknown) => Promise<T>) => fn(adapter),
    };
    database = adapter as unknown as DatabaseService;

    root = mkdtempSync(path.join(os.tmpdir(), 'taxflow-documents-'));
    storage = new StorageService({
      values: { storage: { driver: 'local', dir: root }, jwt: { accessSecret: 'test-secret' } },
    } as unknown as ConfigService);

    documents = new DocumentsService(
      database,
      storage,
      {} as never, // AI client: the extraction path is not exercised here
      new AuditService(database),
      {} as never, // jobs
      {} as never, // fiscal periods
    );

    await db.query(`insert into tenants (id, type, legal_name) values ($1, 'BUSINESS', 'Arta Retail SH.P.K.')`, [TENANT]);
    await db.query(`insert into tenants (id, type, legal_name) values ($1, 'BUSINESS', 'Someone Else SH.P.K.')`, [OTHER_TENANT]);
    await db.query(
      `insert into users (id, email, password_hash, full_name) values ($1, 'arta@arta-retail.example', 'x', 'Arta Krasniqi')`,
      [USER],
    );
  }, 60_000);

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /** A document as uploaded, with its stored file, in the state the user left it. */
  const upload = async (tenantId = TENANT, status = 'NEEDS_REVIEW') => {
    const stored = await storage.put(tenantId, 'invoice.pdf', Buffer.from('%PDF-1.4 mistyped invoice'));
    const row = await db.query<{ id: string }>(
      `insert into documents (tenant_id, filename, mime_type, size_bytes, sha256, storage_key, status, uploaded_by)
       values ($1, 'invoice.pdf', 'application/pdf', 21, $2, $3, $4, $5) returning id`,
      [tenantId, stored.sha256, stored.key, status, USER],
    );
    const id = row.rows[0].id;
    await db.query(
      `insert into extractions (document_id, model, provider, confidence, payload, validations, warnings, raw_text)
       values ($1, 'test', 'local', 0.9, '{}', '[]', '[]', 'text')`,
      [id],
    );
    return { id, storageKey: stored.key };
  };

  const postToLedger = async (documentId: string, occurredOn = '2026-11-10') => {
    await db.query(`update documents set status = 'APPROVED', approved_at = now() where id = $1`, [documentId]);
    const entry = await db.query<{ id: string }>(
      `insert into ledger_entries (tenant_id, document_id, direction, account_code, description,
                                   net_amount, vat_amount, vat_rate, occurred_on, source)
       values ($1, $2, 'EXPENSE', '5110', 'Office supplies', 1200, 216, 0.18, $3, 'AI_EXTRACTION') returning id`,
      [TENANT, documentId, occurredOn],
    );
    return entry.rows[0].id;
  };

  it('deletes a document that never entered the ledger, with its extraction and stored file', async () => {
    const { id, storageKey } = await upload();
    expect(await storage.read(storageKey).then(() => true)).toBe(true);

    const result = await documents.remove(principal, id);

    expect(result).toMatchObject({ deleted: true, ledgerEntriesRemoved: 0, taxPositionChanged: false, fileRemoved: true });
    expect((await db.query('select 1 from documents where id = $1', [id])).rows).toHaveLength(0);
    expect((await db.query('select 1 from extractions where document_id = $1', [id])).rows).toHaveLength(0);
    // The stored file is gone, not merely orphaned.
    await expect(storage.read(storageKey)).rejects.toThrow();

    // The deletion is audited, so "it disappeared" is always explainable.
    const audited = await db.query<{ action: string; actor_email: string; before: { filename: string } }>(
      `select action, actor_email, before from audit_log where action = 'document.deleted'`,
    );
    expect(audited.rows).toHaveLength(1);
    expect(audited.rows[0]).toMatchObject({ actor_email: principal.email, before: { filename: 'invoice.pdf' } });
  });

  it('asks for confirmation before deleting an approved document', async () => {
    const { id } = await upload(TENANT, 'APPROVED');
    await postToLedger(id);

    await expect(documents.remove(principal, id)).rejects.toThrow(/already posted to the ledger/i);
    expect((await db.query('select 1 from documents where id = $1', [id])).rows).toHaveLength(1);
  });

  it('deletes an approved document together with its ledger entry and reports it', async () => {
    const { id } = await upload(TENANT, 'APPROVED');
    await postToLedger(id);

    const result = await documents.remove(principal, id, { acknowledgeApproved: true });

    expect(result).toMatchObject({ ledgerEntriesRemoved: 1, taxPositionChanged: true });
    expect((await db.query('select 1 from documents where id = $1', [id])).rows).toHaveLength(0);
    expect((await db.query('select 1 from ledger_entries where document_id = $1', [id])).rows).toHaveLength(0);

    // The audit entry keeps the figures that left the books.
    const audited = await db.query<{ after: { ledgerEntryRemoved: { net: number; vat: number; occurredOn: string } } }>(
      `select after from audit_log where action = 'document.deleted'`,
    );
    expect(audited.rows[0].after.ledgerEntryRemoved).toMatchObject({ net: 1200, vat: 216, occurredOn: '2026-11-10' });
  });

  it('refuses to delete an approved document whose period is already declared', async () => {
    const { id } = await upload(TENANT, 'APPROVED');
    await postToLedger(id);
    await db.query(
      `insert into declarations (tenant_id, tax_type, period_start, period_end, status, total_declared)
       values ($1, 'VAT', '2026-11-01', '2026-11-30', 'SUBMITTED', 216)`,
      [TENANT],
    );

    await expect(documents.remove(principal, id, { acknowledgeApproved: true })).rejects.toThrow(/already filed/i);

    // Nothing moved: the document, its extraction and its ledger entry are intact.
    expect((await db.query('select 1 from documents where id = $1', [id])).rows).toHaveLength(1);
    expect((await db.query('select 1 from ledger_entries where document_id = $1', [id])).rows).toHaveLength(1);
  });

  it('refuses when another record depends on the document, and says which', async () => {
    const { id } = await upload(TENANT, 'APPROVED');
    await postToLedger(id);
    const obligation = await db.query<{ id: string }>(
      `insert into obligations (tenant_id, tax_type, authority, period_start, period_end, amount, due_date)
       values ($1, 'VAT', 'ATK', '2026-11-01', '2026-11-30', 216, '2026-12-20') returning id`,
      [TENANT],
    );
    await db.query(
      `insert into payments (tenant_id, paid_on, amount, method, confirmation_document_id)
       values ($1, '2026-12-01', 216, 'BANK_TRANSFER', $2)`,
      [TENANT, id],
    );

    await expect(documents.remove(principal, id, { acknowledgeApproved: true })).rejects.toThrow(/1 payment\(s\)/i);
    expect((await db.query('select 1 from obligations where id = $1', [obligation.rows[0].id])).rows).toHaveLength(1);
    expect((await db.query('select 1 from documents where id = $1', [id])).rows).toHaveLength(1);
  });

  it('cannot delete a document that belongs to another organisation', async () => {
    const { id } = await upload(OTHER_TENANT);

    await expect(documents.remove(principal, id)).rejects.toThrow(/not found/i);
    expect((await db.query('select 1 from documents where id = $1', [id])).rows).toHaveLength(1);
  });

  it('lets every role that may upload also undo an upload', () => {
    for (const role of ['CITIZEN', 'BUSINESS_OWNER', 'BUSINESS_ADMIN', 'ACCOUNTANT', 'ACCOUNTANT_SENIOR'] as const) {
      expect({ role, canDelete: ROLE_PERMISSIONS[role].includes('document:delete') }).toEqual({ role, canDelete: true });
    }
    // Read-only roles must not gain it.
    expect(ROLE_PERMISSIONS.VIEWER).not.toContain('document:delete');
  });
});
