import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { MIGRATIONS } from '../src/db/migrations';
import { AuditService } from '../src/audit/audit.service';
import { PlatformService } from '../src/platform/platform.service';
import { TenantService } from '../src/identity/tenant.service';
import type { ConfigService } from '../src/config/config.service';
import type { DatabaseService } from '../src/db/database.service';
import type { StorageService } from '../src/storage/storage.service';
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
    mustChangePassword: false,
    isImpersonation: false,
    ip: '127.0.0.1',
    userAgent: 'test',
    requestId: 'req-1',
  };

  const departments = { values: { security: { bcryptRounds: 4 } } } as unknown as ConfigService;

  // Deleting an organisation also clears its stored files; the tests have no
  // storage directory, so they record the call instead.
  let storageCalls: string[] = [];
  const storage = {
    purgeTenant: async (tenantId: string) => {
      storageCalls.push(tenantId);
      return { removedFiles: 0, removedBytes: 0 };
    },
  } as unknown as StorageService;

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
    storageCalls = [];
    platform = new PlatformService(database, audit, departments, storage);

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
    // The password was supplied, so nothing is generated and nothing is echoed —
    // but it is still a credential somebody else chose, so the owner must replace
    // it at first sign-in.
    expect(result.owner.temporaryPassword).toBeUndefined();
    expect(result.owner.mustChangePassword).toBe(true);

    const owner = await db.query<{ must_change_password: boolean }>(
      'select must_change_password from users where lower(email) = $1',
      ['arta@arta-retail.example'],
    );
    expect(owner.rows[0].must_change_password).toBe(true);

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
    // An existing account keeps the password its owner already chose.
    expect(second.owner.mustChangePassword).toBe(false);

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

  /**
   * Registering happens once, from a form somebody filled in by hand. A typo in
   * the business number or the wrong municipality then travels into every
   * declaration that organisation files, so the administrator has to be able to
   * put it right — and the correction has to be as visible as the original entry.
   */
  it('corrects a registered name, business number, VAT number and municipality', async () => {
    const { tenant } = await create();
    const municipality = await db.query<{ id: string }>(
      `insert into municipalities (code, name_sq, name_en) values ('PR', 'Prishtina', 'Pristina') returning id`,
    );
    const municipalityId = municipality.rows[0].id;

    const result = await platform.update(
      tenant.id,
      {
        legalName: 'Arta Retail Sh.p.k.',
        nui: '822222222',
        vatNumber: 'k822222222',
        vatRegistered: true,
        industry: 'Wholesale',
        municipalityId,
      },
      ADMIN,
    );

    expect(result.changed).toBe(true);
    expect(result.tenant).toMatchObject({
      legal_name: 'Arta Retail Sh.p.k.',
      nui: '822222222',
      // Stored in the canonical shape, whatever case was typed.
      vat_number: 'K822222222',
      industry: 'Wholesale',
      municipality_id: municipalityId,
    });
    // The display name followed the registered name because it was never set by hand.
    expect(result.tenant.display_name).toBe('Arta Retail Sh.p.k.');

    const audited = await db.query<{ action: string; before: Record<string, unknown>; after: Record<string, unknown> }>(
      `select action, before, after from audit_log where action = 'organisation.updated'`,
    );
    expect(audited.rows).toHaveLength(1);
    expect(audited.rows[0].before).toMatchObject({ legal_name: 'Arta Retail SH.P.K.', nui: '811111111' });
    expect(audited.rows[0].after).toMatchObject({ legal_name: 'Arta Retail Sh.p.k.', nui: '822222222' });
  });

  it('refuses a correction that takes another organisation\'s business number', async () => {
    const { tenant: first } = await create();
    const { tenant: second } = await create({
      legalName: 'Berisha Accounting',
      nui: '833333333',
      owner: { fullName: 'Lirije Berisha', email: 'lirije@berisha.example', password: 'Kalon-Fjala-123' },
    });

    await expect(platform.update(second.id, { nui: '811111111' }, ADMIN)).rejects.toThrow(/already registered/i);

    // Its own number is not a conflict with itself.
    const kept = await platform.update(second.id, { nui: '833333333', industry: 'Accounting' }, ADMIN);
    expect(kept.tenant.nui).toBe('833333333');
    expect(first.nui).toBe('811111111');
  });

  it('refuses a malformed VAT number and an unknown municipality', async () => {
    const { tenant } = await create();

    await expect(platform.update(tenant.id, { vatNumber: '822222222' }, ADMIN)).rejects.toThrow(/K811234567/);
    await expect(
      platform.update(tenant.id, { municipalityId: '99999999-9999-4999-8999-999999999999' }, ADMIN),
    ).rejects.toThrow(/unknown municipality/i);
    await expect(platform.update(tenant.id, { legalName: ' ' }, ADMIN)).rejects.toThrow(/registered name/i);
    await expect(platform.update(tenant.id, {}, ADMIN)).rejects.toThrow(/No supported field/i);
  });

  it('writes nothing when the correction matches what is already stored', async () => {
    const { tenant } = await create();

    const unchanged = await platform.update(tenant.id, { legalName: 'Arta Retail SH.P.K.', nui: '811111111' }, ADMIN);
    expect(unchanged.changed).toBe(false);

    const audited = await db.query(`select id from audit_log where action = 'organisation.updated'`);
    expect(audited.rows).toHaveLength(0);
  });

  it('clears a display name so the registered name shows again', async () => {
    const { tenant } = await create({ displayName: 'Arta' });

    const cleared = await platform.update(tenant.id, { displayName: '' }, ADMIN);
    expect(cleared.tenant.display_name).toBe('Arta Retail SH.P.K.');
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

  // ------------------------------------------------------------------ erasure
  const seedTenantRecords = async (tenantId: string) => {
    const rulePack = await db.query<{ id: string }>(
      `insert into rule_packs (jurisdiction, version, title, effective_from, hash)
       values ('XK', 'test-1', 'Test pack', '2026-01-01', 'hash') returning id`,
    );
    const packId = rulePack.rows[0].id;
    await db.query(
      `insert into documents (tenant_id, filename, mime_type, size_bytes, sha256, storage_key)
       values ($1, 'invoice.pdf', 'application/pdf', 1024, 'sha', $2)`,
      [tenantId, `${tenantId}/invoice.pdf`],
    );
    await db.query(
      `insert into tax_computations (tenant_id, tax_type, period_start, period_end, rule_pack_id,
                                     rule_pack_hash, inputs, result, total_due)
       values ($1, 'VAT', '2026-01-01', '2026-01-31', $2, 'h', '{}' , '{}', 216)`,
      [tenantId, packId],
    );
    await db.query(
      `insert into obligations (tenant_id, tax_type, authority, period_start, period_end, amount, due_date)
       values ($1, 'VAT', 'ATK', '2026-01-01', '2026-01-31', 216, '2026-02-20')`,
      [tenantId],
    );
  };

  it('shows what deleting an organisation would remove, before anything is deleted', async () => {
    const { tenant } = await create();
    await seedTenantRecords(tenant.id);

    const preview = await platform.deletionPreview(tenant.id, ADMIN);
    expect(preview.canDelete).toBe(true);
    expect(preview.blockers).toEqual([]);
    expect(preview.requiresConfirmation).toBe('Arta Retail SH.P.K.');
    expect(preview.counts).toMatchObject({
      members: 1,
      documents: 1,
      documentBytes: 1024,
      computations: 1,
      obligations: 1,
    });
    // The owner loses their only organisation, so the screen warns about them.
    expect(preview.accountsToDisable.map((account) => account.email)).toEqual(['arta@arta-retail.example']);

    // Nothing was actually touched by asking.
    const still = await db.query('select id from tenants where id = $1', [tenant.id]);
    expect(still.rows).toHaveLength(1);
  });

  it('refuses to delete unless the organisation name is typed exactly', async () => {
    const { tenant } = await create();

    await expect(platform.purge(tenant.id, ADMIN, {})).rejects.toThrow(/Type the name of the organisation/i);
    await expect(platform.purge(tenant.id, ADMIN, { confirm: 'Arta' })).rejects.toThrow(/Type the name of the organisation/i);

    const still = await db.query('select id from tenants where id = $1', [tenant.id]);
    expect(still.rows).toHaveLength(1);
  });

  it('deletes an organisation completely, including snapshots the append-only guard protects', async () => {
    const { tenant } = await create();
    await seedTenantRecords(tenant.id);

    const result = await platform.purge(tenant.id, ADMIN, {
      confirm: '  arta retail sh.p.k. ',
      reason: 'Customer asked for erasure',
    });

    expect(result.deleted).toBe(true);
    expect(result.organisationRemoved).toBe(true);
    expect(result.removed.documents).toBe(1);
    expect(result.disabledAccounts.map((account) => account.email)).toEqual(['arta@arta-retail.example']);
    // The stored files are cleared as part of the same operation.
    expect(storageCalls).toEqual([tenant.id]);

    const tenantRow = await db.query('select id from tenants where id = $1', [tenant.id]);
    expect(tenantRow.rows).toHaveLength(0);

    for (const table of [
      'memberships',
      'documents',
      'tax_computations',
      'obligations',
      'notifications',
      'settings',
    ]) {
      const left = await db.query(`select 1 from ${table} where tenant_id = $1`, [tenant.id]);
      expect({ table, rows: left.rows.length }).toEqual({ table, rows: 0 });
    }

    // The owner no longer has a way in: the account is disabled and its sessions
    // are revoked, but the row itself stays so the audit trail keeps its meaning.
    const owner = await db.query<{ status: string }>(
      'select status from users where lower(email) = $1',
      ['arta@arta-retail.example'],
    );
    expect(owner.rows[0].status).toBe('DELETED');

    // The audit chain keeps the record of who erased what — it is not erased with it.
    const audited = await db.query<{ action: string; actor_id: string; after: Record<string, unknown> }>(
      `select action, actor_id, after from audit_log where action = 'organisation.deleted'`,
    );
    expect(audited.rows).toHaveLength(1);
    expect(audited.rows[0].actor_id).toBe(ADMIN.userId);
    expect(audited.rows[0].after).toMatchObject({ reason: 'Customer asked for erasure' });

    // The activity feed still names the organisation after its row is gone.
    const activity = await platform.activity(5);
    expect(activity.items[0]).toMatchObject({ action: 'organisation.deleted', tenant_name: 'Arta Retail SH.P.K.' });
  });

  it('leaves the append-only guard in place for ordinary code', async () => {
    const { tenant } = await create();
    await seedTenantRecords(tenant.id);

    await expect(
      db.query('delete from tax_computations where tenant_id = $1', [tenant.id]),
    ).rejects.toThrow(/immutable snapshots/i);
    await expect(platform.purge(tenant.id, ADMIN, { confirm: 'Arta Retail SH.P.K.' })).resolves.toMatchObject({
      deleted: true,
    });
  });

  it('keeps an account that also belongs to another organisation', async () => {
    const first = await create();
    const second = await create({ legalName: 'Arta Logistics SH.P.K.', nui: '822222222', vatNumber: null });

    await platform.purge(first.tenant.id, ADMIN, { confirm: 'Arta Retail SH.P.K.' });

    const owner = await db.query<{ id: string; status: string }>(
      'select id, status from users where lower(email) = $1',
      ['arta@arta-retail.example'],
    );
    expect(owner.rows[0].status).toBe('ACTIVE');

    const memberships = await db.query<{ tenant_id: string }>(
      'select tenant_id from memberships where user_id = $1',
      [owner.rows[0].id],
    );
    expect(memberships.rows.map((row) => row.tenant_id)).toEqual([second.tenant.id]);
  });

  it('revives a disabled account when the same person is registered again', async () => {
    const { tenant } = await create();
    await platform.purge(tenant.id, ADMIN, { confirm: 'Arta Retail SH.P.K.' });

    const again = await create({
      legalName: 'Arta Retail SH.P.K.',
      nui: '811111111',
      owner: { fullName: 'Arta Krasniqi', email: 'arta@arta-retail.example' },
    });
    expect(again.owner.revivedAccount).toBe(true);
    expect(again.owner.linkedExistingAccount).toBe(false);
    // A revived account needs a password the person can be told, so one is issued.
    expect(again.owner.temporaryPassword).toMatch(/^(?=.*[A-Za-z])(?=.*\d).{12,}$/);

    const owner = await db.query<{ status: string }>('select status from users where lower(email) = $1', [
      'arta@arta-retail.example',
    ]);
    expect(owner.rows[0].status).toBe('ACTIVE');
  });

  it('will not let an administrator delete an organisation they belong to', async () => {
    const { tenant } = await create();
    const member: Principal = { ...ADMIN, tenantId: tenant.id, permissions: ['platform:admin', 'document:read'] };
    // An administrator who also happens to be a member of the organisation.
    await db.query(
      `insert into users (id, email, password_hash, full_name) values ($1, $2, 'x', 'Doruntina Hoxha')`,
      [ADMIN.userId, ADMIN.email],
    );
    await db.query(`insert into memberships (user_id, tenant_id, role) values ($1, $2, 'BUSINESS_OWNER')`, [
      ADMIN.userId,
      tenant.id,
    ]);

    const preview = await platform.deletionPreview(tenant.id, member);
    expect(preview.canDelete).toBe(false);
    expect(preview.blockers[0]).toMatch(/member of this organisation/i);
    await expect(platform.purge(tenant.id, member, { confirm: 'Arta Retail SH.P.K.' })).rejects.toThrow(
      /member of this organisation/i,
    );
  });

  it('never deletes an institution tenant', async () => {
    await expect(platform.deletionPreview(ADMIN.tenantId, ADMIN)).rejects.toThrow(/not found/i);
    await expect(
      platform.purge(ADMIN.tenantId, ADMIN, { confirm: 'TAXFLOW AI Operations' }),
    ).rejects.toThrow(/not found/i);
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
