import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { MIGRATIONS } from '../src/db/migrations';
import { AuditService } from '../src/audit/audit.service';
import type { DatabaseService } from '../src/db/database.service';

/**
 * The audit trail is the product's evidence layer: if the chain can fork or a
 * row can be rewritten, nothing else in the file is trustworthy. These tests
 * run the real migrations against an embedded Postgres so the triggers and the
 * ordering behave exactly as they do in production.
 */
describe('audit chain', () => {
  let db: PGlite;
  let audit: AuditService;

  const TENANT = '11111111-1111-4111-8111-111111111111';
  const USER = '22222222-2222-4222-8222-222222222222';
  const DOC_A = '33333333-3333-4333-8333-333333333333';
  const DOC_B = '44444444-4444-4444-8444-444444444444';
  const OTHER_TENANT = '55555555-5555-4555-8555-555555555555';

  const head = async () =>
    (await db.query<{ hash: string | null }>('select hash from audit_log order by seq desc limit 1')).rows[0]?.hash ?? null;

  beforeAll(async () => {
    db = await PGlite.create();
    for (const migration of MIGRATIONS) await db.exec(migration.sql);
    const adapter = {
      query: async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows ?? [],
      one: async (sql: string, params: unknown[] = []) => ((await db.query(sql, params)).rows ?? [])[0] ?? null,
      exec: (sql: string) => db.exec(sql),
      // Real transactions are exercised by the API boot/seed; here the chain
      // logic only needs the ambient client handed back.
      tx: async <T>(fn: (client: unknown) => Promise<T>) => fn(adapter),
    };
    audit = new AuditService(adapter as unknown as DatabaseService);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it('links entries in insertion order and verifies', async () => {
    await audit.record({ action: 'invoice.approved', tenantId: TENANT, actorId: USER, entityType: 'document', entityId: DOC_A });
    await audit.record({ action: 'invoice.approved', tenantId: TENANT, actorId: USER, entityType: 'document', entityId: DOC_B });
    await audit.record({ action: 'declaration.submitted', tenantId: TENANT, actorId: USER });

    const result = await audit.verifyChain(null);
    expect(result.valid).toBe(true);
    expect(result.checked).toBe(3);
    expect(result.recomputed).toBe(3);
  });

  it('orders by seq even when timestamps tie', async () => {
    // Two rows written inside one transaction share created_at; the chain must
    // still follow insertion order.
    await db.exec('begin');
    await audit.record({ action: 'payroll.run', tenantId: TENANT, actorId: USER });
    await audit.record({ action: 'payroll.run', tenantId: TENANT, actorId: USER });
    await db.exec('commit');

    const seqs = (await db.query<{ seq: string }>('select seq from audit_log order by seq')).rows.map((r) => r.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect((await audit.verifyChain(null)).valid).toBe(true);
  });

  it('verifies one tenant across an interleaved global chain', async () => {
    // Another tenant's activity sits between this tenant's rows. That must not
    // look like tampering, and it must not hide real tampering either.
    await audit.record({ action: 'invoice.approved', tenantId: TENANT, actorId: USER });
    await audit.record({ action: 'invoice.approved', tenantId: OTHER_TENANT, actorId: USER });
    await audit.record({ action: 'invoice.approved', tenantId: TENANT, actorId: USER });

    expect((await audit.verifyChain(null)).valid).toBe(true);
    const mine = await audit.verifyChain(TENANT);
    expect(mine.valid).toBe(true);
    expect(mine.checked).toBeGreaterThan(3);
    expect(mine.recomputed).toBe(mine.checked);
  });

  it('detects a rewritten payload', async () => {
    const linked = await head();
    const forged = await db.query<{ id: string }>(
      `insert into audit_log (tenant_id, action, prev_hash, hash, body)
       values ($4, 'declaration.submitted', $1, $2, $3) returning id`,
      [linked, 'f'.repeat(64), '{"ac":"declaration.submitted","t":"11111111-1111-4111-8111-111111111111"}', TENANT],
    );

    const result = await audit.verifyChain(null);
    expect(result.valid).toBe(false);
    expect(result.brokenAt).toBe(forged.rows[0]?.id);
  });

  it('refuses to let the database rewrite history', async () => {
    await expect(db.query(`update audit_log set action = 'rewritten'`)).rejects.toThrow(/append-only/i);
    await expect(db.query('delete from audit_log')).rejects.toThrow(/append-only/i);
  });
});
