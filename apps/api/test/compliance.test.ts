import { beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { MIGRATIONS } from '../src/db/migrations';
import { ComplianceService } from '../src/compliance/compliance.service';
import { ObligationsService } from '../src/payments/obligations.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { localizeSignalText } from '../src/risk/risk.localize';
import { localizeTaxResult } from '../src/tax/tax.localize';
import { composeAnswer, ASSISTANT_NOTICE } from '../src/assistant/compose';
import { collectNumbers, ungroundedNumbers } from '../src/assistant/grounding';
import { computeVat } from '../src/tax/engine/kernel';
import { PERIOD, ruleSet } from './helpers';
import type { DatabaseService } from '../src/db/database.service';
import type { Principal } from '../src/rbac/request-context';

/**
 * The Albanian interface must be Albanian everywhere, including the text the API
 * writes and the text the tax kernel emits. These tests pin the four places that
 * used to leak English: the payment plan, the assistant's own composer, the stored
 * risk signals and notifications, and the derivation labels.
 *
 * They also pin the promise behind the payment plan: it says what to pay, in what
 * order, and why — and it never dresses the internal indicator up as a state score.
 */
describe('payment plan, localisation and the assistant', () => {
  let db: PGlite;
  let database: DatabaseService;
  let compliance: ComplianceService;
  let notifications: NotificationsService;

  const TENANT = '33333333-3333-4333-8333-333333333333';
  const OTHER = '44444444-4444-4444-8444-444444444444';

  const principal = (overrides: Partial<Principal> = {}): Principal => ({
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'owner@example.com',
    fullName: 'Owner',
    sessionId: 'session-1',
    tenantId: TENANT,
    tenantType: 'BUSINESS',
    tenantName: 'Test SH.P.K.',
    role: 'OWNER',
    permissions: ['obligation:read', 'document:read'],
    locale: 'sq',
    mustChangePassword: false,
    isImpersonation: false,
    ip: '127.0.0.1',
    userAgent: 'test',
    requestId: 'req-1',
    ...overrides,
  });

  const today = new Date().toISOString().slice(0, 10);
  const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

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
    compliance = new ComplianceService(database, new ObligationsService(database));
    notifications = new NotificationsService(database);

    await db.query(`insert into tenants (id, type, legal_name) values ($1, 'BUSINESS', 'Test SH.P.K.')`, [TENANT]);
    await db.query(`insert into tenants (id, type, legal_name) values ($1, 'BUSINESS', 'Pastër SH.P.K.')`, [OTHER]);

    // One obligation already past its due date, one due inside the month.
    await db.query(
      `insert into obligations (tenant_id, tax_type, authority, period_start, period_end, amount, due_date, status)
       values ($1, 'VAT', 'TAX_ADMINISTRATION', '2026-10-01', '2026-10-31', 940.50, $2, 'OPEN')`,
      [TENANT, daysFromNow(-12)],
    );
    await db.query(
      `insert into obligations (tenant_id, tax_type, authority, period_start, period_end, amount, due_date, status)
       values ($1, 'CIT', 'TAX_ADMINISTRATION', '2026-01-01', '2026-09-30', 420, $2, 'OPEN')`,
      [TENANT, daysFromNow(9)],
    );
    await db.query(
      `insert into documents (tenant_id, filename, mime_type, size_bytes, sha256, storage_key, status)
       values ($1, 'fature.pdf', 'application/pdf', 1000, 'abc', 'key', 'NEEDS_REVIEW')`,
      [TENANT],
    );
    await db.query(
      `insert into risk_signals (tenant_id, code, category, severity, score, title, explanation, evidence)
       values ($1, 'DUPLICATE_INVOICE', 'INVOICE', 'HIGH', 85, 'Invoice 44 recorded more than once', 'English text', $2)`,
      [TENANT, JSON.stringify({ invoiceNumber: '44', occurrences: 2, total: 1180 })],
    );
  }, 60_000);

  /* --------------------------------------------------------- payment plan -- */

  it('puts the overdue obligation first and keeps a running total', async () => {
    const plan = await compliance.plan(TENANT, 'sq');
    expect(plan.totalOutstanding).toBe(1360.5);
    expect(plan.totalOverdue).toBe(940.5);
    expect(plan.overdue).toHaveLength(1);
    expect(plan.dueSoon).toHaveLength(1);
    expect(plan.steps[0].code).toBe('PAY_OVERDUE');
    expect(plan.steps.map((step) => step.code)).toContain('APPROVE_DOCUMENTS');
    expect(plan.steps.map((step) => step.code)).toContain('CLEAR_SIGNALS');
    expect(plan.next?.dueDate).toBe(daysFromNow(-12));
  }, 60_000);

  it('explains what pulls the internal indicator down, and never calls it a state score', async () => {
    const plan = await compliance.plan(TENANT, 'sq');
    expect(plan.health.score).toBeLessThan(100);
    expect(plan.health.band).not.toBe('GOOD');
    const codes = plan.health.reasons.map((reason) => reason.code);
    expect(codes).toContain('OVERDUE_OBLIGATIONS');
    expect(codes).toContain('HIGH_RISK_SIGNALS');
    expect(codes).toContain('DOCUMENTS_NOT_APPROVED');
    for (const reason of plan.health.reasons) {
      expect(reason.text).not.toMatch(/the |your |overdue obligation/);
    }
  }, 60_000);

  it('says nothing to pay for a clean tenant instead of inventing a step', async () => {
    const plan = await compliance.plan(OTHER, 'sq');
    expect(plan.totalOutstanding).toBe(0);
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].code).toBe('ALL_CLEAR');
    expect(plan.health.score).toBe(100);
    expect(plan.health.band).toBe('GOOD');
  }, 60_000);

  it('is scoped to the tenant asking for it', async () => {
    const plan = await compliance.plan(OTHER, 'en');
    expect(plan.overdue).toHaveLength(0);
    expect(plan.totalOutstanding).toBe(0);
  }, 60_000);

  /* ----------------------------------------------------------- assistant -- */

  it('answers "what must I pay" in Albanian, grounded in the plan figures', async () => {
    const plan = await compliance.plan(TENANT, 'sq');
    const context = { plan, position: { obligations: { outstanding: plan.totalOutstanding } } };
    const answer = composeAnswer('PAYMENT_PLAN', context, 'sq');

    expect(answer).toContain('Treguesi yt i brendshëm i shëndetit');
    expect(answer).toContain('jo notë e shtetit');
    expect(answer).toContain('Radha e veprimeve');
    expect(answer).not.toMatch(/Your internal|What to do, in order|You have /);
    // The Albanian answer must still pass the grounding check: it may only state
    // figures that came out of the plan.
    expect(ungroundedNumbers(answer, collectNumbers(context))).toEqual([]);
  }, 60_000);

  it('speaks English when the reader is in English', async () => {
    const plan = await compliance.plan(TENANT, 'en');
    const answer = composeAnswer('PAYMENT_PLAN', { plan }, 'en');
    expect(answer).toContain('Your internal health indicator');
    expect(answer).not.toContain('Për të mos pasur');
    expect(ASSISTANT_NOTICE.en).toContain('not legal or tax advice');
  }, 60_000);

  it('has a disclaimer in both languages', () => {
    expect(ASSISTANT_NOTICE.sq).toContain('jo këshillë ligjore');
    expect(ASSISTANT_NOTICE.en).toContain('not legal or tax advice');
  });

  /* --------------------------------------------------- stored English text -- */

  it('re-words a stored risk signal in Albanian from its evidence', () => {
    const signal = localizeSignalText(
      {
        code: 'DUPLICATE_INVOICE',
        title: 'Invoice 44 recorded more than once',
        explanation: 'English text',
        evidence: { invoiceNumber: '44', occurrences: 2, total: 1180 },
      },
      'sq',
    );
    expect(signal.title).toContain('Fatura 44');
    expect(signal.explanation).toContain('herë');
    expect(signal.explanation).toContain('1180.00');
  });

  it('leaves an unknown signal code alone rather than guessing', () => {
    const signal = localizeSignalText({ code: 'SOMETHING_NEW', title: 'New', explanation: 'Details' }, 'sq');
    expect(signal.title).toBe('New');
  });

  it('returns notifications in the language the request asked for', async () => {
    await notifications.create(TENANT, {
      kind: 'INFO',
      title: 'Organisation created',
      body: `${'Test SH.P.K.'} is ready. Open Getting started to see how uploads, review, tax and filings fit together.`,
      titleSq: 'Organizata u krijua',
      bodySq: 'Test SH.P.K. është gati.',
    });
    // A row written before the platform carried Albanian text.
    await notifications.create(TENANT, {
      kind: 'INFO',
      title: 'Organisation created',
      body: 'Test SH.P.K. is ready. Open Getting started to see how uploads, review, tax and filings fit together.',
    });

    const sq = await notifications.list(principal());
    const en = await notifications.list(principal({ locale: 'en' }));

    expect(sq.every((row) => row.title === 'Organizata u krijua')).toBe(true);
    expect(sq.map((row) => row.body)).toContain('Test SH.P.K. është gati.');
    expect(sq.map((row) => row.body).some((body) => body.includes('Hap Udhëzuesin'))).toBe(true);
    expect(sq.some((row) => row.body.includes('Getting started'))).toBe(false);
    expect(en.every((row) => row.title === 'Organisation created')).toBe(true);
  }, 60_000);

  /* ------------------------------------------------------------ derivation -- */

  it('renders the tax derivation in Albanian without touching the numbers', () => {
    const result = computeVat(ruleSet(), {
      ...PERIOD,
      sales: [
        { net: 10_000, category: 'STANDARD' },
        { net: 2_000, category: 'REDUCED' },
      ],
      purchases: [{ net: 4_000, category: 'STANDARD', vatAmount: 720, deductible: true }],
    });

    const sq = localizeTaxResult(result, 'sq');
    const labels = sq.steps.map((step) => step.label).join(' | ');
    expect(labels).toContain('TVSH e dalë');
    expect(labels).not.toContain('Output VAT');
    expect(sq.lines.map((line) => line.label).join(' | ')).toContain('TVSH');
    expect(sq.totalDue).toBe(result.totalDue);
    expect(sq.steps.map((step) => step.amount)).toEqual(result.steps.map((step) => step.amount));

    // English stays exactly as the kernel emitted it.
    expect(localizeTaxResult(result, 'en')).toBe(result);
  });
});
