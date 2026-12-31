import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { MIGRATIONS } from '../src/db/migrations';
import { AuditService } from '../src/audit/audit.service';
import { PlatformService } from '../src/platform/platform.service';
import { TenantService } from '../src/identity/tenant.service';
import type { ConfigService } from '../src/config/config.service';
import type { DatabaseService } from '../src/db/database.service';
import type { Principal } from '../src/rbac/request-context';

/**
 * Platform administration: only a `platform:admin` account may create an
 * organisation, and creating one has to leave a usable account behind — a
 * tenant with an owner, a membership and the default settings, all in one
 * transaction, plus an audit entry naming the administrator who did it.
 */
describe('platform administration', () => {
  let db: PGlite;
  let platform: PlatformService;
  let audit: AuditService;
  let database: DatabaseService;

  const ADMIN: Principal = {
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'admin@taxflow.example',
    fullName: 'Doruntina Hoxha',
    sessionId: 'session-1',
    tenantId: '22222222-2222-4222-8222-222222222222',
    tenantType: 'INSTITUTION',
    tenantName: 'TAXFLOW AI Operations',
    role: 'PLATFORM_ADMIN',
    permissions: ['platform:admin'],
    locale: 'sq',
    isImpersonation: false,
    ip: '127.0.0.1',
    userAgent: 'test',
    requestId: 'req-1',
  };

  const departments = { values: { security: { bcryptRounds: 4 } } } as unknown as ConfigService;

  // A fresh embedded Postgres per test: audit_log is append-only by design, so
  // tests cannot clean up after themselves and must not share a database.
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
    audit = new AuditService(database);
    platform = new PlatformService(database, audit, departments);

    // The administrator's own tenant: an institution, which must never appear in
    // the corporate list.
    await db.query(
      `insert into tenants (id, type, legal_name) values ($1, 'INSTITUTION', 'TAXFLOW AI Operations')`,
      [ADMIN.tenantId],
    );
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  const create = (overrides: Record<string, unknown> = {}) =>
    platform.create(
      {
        legalName: 'Arta Retail SH.P.K.',
        type: 'BUSINESS',
        nui: '811111111',
        vatRegistered: true,
        vatNumber: 'K811111111',
        industry: 'Retail',
        owner: { fullName: 'Arta Krasniqi', email: 'arta@arta-retail.example', password: 'Kalon-Fjala-123' },
        ...overrides,
      } as never,
      ADMIN,
    );

  it('creates the organisation, its owner and the default settings in one go', async () => {
    const result = await create();

    expect(result.tenant.legal_name).toBe('Arta Retail SH.P.K.');
    expect(result.tenant.type).toBe('BUSINESS');
    expect(result.owner.role).toBe('BUSINESS_OWNER');
    expect(result.owner.linkedExistingAccount).toBe(false);
    // The password was supplied, so nothing is generated and nothing is echoed.
    expect(result.owner.temporaryPassword).toBeUndefined();

    const membership = await db.query<{ role: string; email: string }>(
      `select m.role, u.email from memberships m join users u on u.id = m.user_id where m.tenant_id = $1`,
      [result.tenant.id],
    );
    expect(membership.rows).toHaveLength(1);
    expect(membership.rows[0]).toMatchObject({ role: 'BUSINESS_OWNER', email: 'arta@arta-retail.example' });

    const settings = await db.query('select key from settings where tenant_id = $1', [result.tenant.id]);
    expect(settings.rows.map((row) => (row as { key: string }).key)).toContain('notifications');

    const audited = await db.query<{ action: string; actor_id: string; tenant_id: string }>(
      `select action, actor_id, tenant_id from audit_log where action = 'organisation.created'`,
    );
    expect(audited.rows).toHaveLength(1);
    expect(audited.rows[0]).toMatchObject({ actor_id: ADMIN.userId, tenant_id: result.tenant.id });
  });

  it('generates a one-time password when none is supplied', async () => {
    const result = await create({ owner: { fullName: 'Arta Krasniqi', email: 'arta2@arta-retail.example' } });

    expect(result.owner.temporaryPassword).toBeTruthy();
    expect(result.owner.temporaryPassword!.length).toBeGreaterThanOrEqual(12);
    // The generated password must satisfy the policy the API enforces on a typed
    // one: letters *and* digits. A base64 slice failed this ~13% of the time.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const generated = await create({
        legalName: `Password Check ${attempt} SH.P.K.`,
        nui: `83300000${attempt}`,
        owner: { fullName: 'Password Check', email: `password.check.${attempt}@example.com` },
      });
      expect(generated.owner.temporaryPassword).toMatch(/^(?=.*[A-Za-z])(?=.*\d).{12,}$/);
    }

    // It is stored hashed: the clear value never reaches the database.
    const stored = await db.query<{ password_hash: string }>(
      'select password_hash from users where lower(email) = $1',
      ['arta2@arta-retail.example'],
    );
    expect(stored.rows[0].password_hash).not.toContain(result.owner.temporaryPassword!);
    expect(stored.rows[0].password_hash.startsWith('$2')).toBe(true);
  });

  it('links an existing account to a second organisation instead of failing', async () => {
    await create();
    const second = await create({ legalName: 'Arta Logistics SH.P.K.', nui: '822222222', vatNumber: null });

    expect(second.owner.linkedExistingAccount).toBe(true);
    expect(second.owner.temporaryPassword).toBeUndefined();

    const memberships = await db.query(
      `select count(*) as count from memberships m join users u on u.id = m.user_id
        where lower(u.email) = 'arta@arta-retail.example'`,
    );
    expect(Number((memberships.rows[0] as { count: string }).count)).toBe(2);
  });

  it('refuses a business number that is already registered', async () => {
    await create();
    await expect(create({ legalName: 'Copycat SH.P.K.', owner: { fullName: 'Someone Else', email: 'x@example.com' } })).rejects.toThrow(
      /already registered/i,
    );
  });

  it('refuses invalid identifiers and institution tenants', async () => {
    await expect(create({ nui: '12345' })).rejects.toThrow(/9 digits/i);
    await expect(create({ nui: '899999999', vatNumber: '811234567' })).rejects.toThrow(/K811234567/);
    await expect(create({ nui: '877777777', type: 'INSTITUTION' })).rejects.toThrow(/institution tenants/i);
    await expect(
      create({ nui: '866666666', owner: { fullName: 'Weak', email: 'weak@example.com', password: 'short' } }),
    ).rejects.toThrow(/at least 12 characters/i);
  });

  it('suspends an organisation and records who did it', async () => {
    const { tenant } = await create();
    const updated = await platform.update(tenant.id, { status: 'SUSPENDED' }, ADMIN);

    expect(updated.tenant.status).toBe('SUSPENDED');
    const audited = await db.query<{ action: string; before: { status?: string }; after: { status?: string } }>(
      `select action, before, after from audit_log where action = 'organisation.status_changed'`,
    );
    expect(audited.rows[0]).toMatchObject({ action: 'organisation.status_changed', after: { status: 'SUSPENDED' } });
  });

  it('lists organisations with their owner and hides institution tenants', async () => {
    const { tenant } = await create();
    const list = await platform.list({});

    expect(list.items.map((item) => item.id)).toContain(tenant.id);
    expect(list.items.map((item) => item.id)).not.toContain(ADMIN.tenantId);
    const created = list.items.find((item) => item.id === tenant.id)!;
    expect(created.owner_email).toBe('arta@arta-retail.example');
    expect(created.members).toBe(1);
    expect(created.outstanding).toBe(0);

    const filtered = await platform.list({ query: 'arta', status: 'ACTIVE' });
    expect(filtered.items).toHaveLength(1);
    expect((await platform.list({ status: 'SUSPENDED' })).items).toHaveLength(0);
  });

  it('reports platform totals', async () => {
    await create();
    const overview = await platform.overview();

    expect(overview.organisations).toBe(1);
    expect(overview.activeOrganisations).toBe(1);
    expect(overview.users).toBe(1);
    expect(overview.byType).toEqual([{ type: 'BUSINESS', count: 1 }]);
  });

  it('starts a fresh organisation at the first document, and remembers a dismissed guide', async () => {
    const businessOwner = {
      legalName: 'Onboarding Test SH.P.K.',
      type: 'BUSINESS' as const,
      nui: '899000111',
      vatRegistered: false,
      owner: { fullName: 'Blerim Hoxha', email: 'blerim.hoxha@example.com', locale: 'sq' as const },
      meta: {},
    };
    const created = await platform.create(businessOwner, ADMIN);

    const owner: Principal = {
      ...ADMIN,
      tenantId: created.tenant.id,
      tenantType: 'BUSINESS',
      tenantName: 'Onboarding Test SH.P.K.',
      role: 'BUSINESS_OWNER',
      permissions: ['document:read', 'settings:manage'],
    };
    const tenant = new TenantService(database, audit);

    const fresh = await tenant.onboarding(owner);
    expect(fresh.isNew).toBe(true);
    expect(fresh.done.organisation).toBe(true);
    expect(fresh.done.upload).toBe(false);
    expect(fresh.nextStep).toBe('upload');
    expect(fresh.total).toBe(5);
    expect(fresh.completed).toBe(0);
    expect(fresh.tenant.name).toBe('Onboarding Test SH.P.K.');

    // The welcome notification created with the tenant points at the guide.
    const notification = await db.query<{ title: string; body: string }>(
      `select title, body from notifications where tenant_id = $1 order by created_at desc limit 1`,
      [created.tenant.id],
    );
    expect(notification.rows[0].body).toContain('Getting started');

    await tenant.updateSettings(owner, 'onboarding', { dismissed: true });
    const dismissed = await tenant.onboarding(owner);
    expect(dismissed.dismissed).toBe(true);
  });
});
