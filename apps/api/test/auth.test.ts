import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { MIGRATIONS } from '../src/db/migrations';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { AuthGuard } from '../src/auth/auth.guard';
import { PlatformService } from '../src/platform/platform.service';
import { ALLOW_PENDING_PASSWORD } from '../src/rbac/request-context';
import type { ConfigService } from '../src/config/config.service';
import type { DatabaseService } from '../src/db/database.service';
import type { Principal } from '../src/rbac/request-context';
import type { StorageService } from '../src/storage/storage.service';

/**
 * The password a corporate is handed at registration.
 *
 * A platform administrator creates the organisation and hands over a password it
 * chose (or generated). That credential must not survive the owner's first
 * session: the account is flagged, the API serves nothing but the change itself
 * until it is replaced, and the change kills any other session opened with it.
 */
describe('first sign-in of a provisioned account', () => {
  let db: PGlite;
  let database: DatabaseService;
  let auth: AuthService;
  let platform: PlatformService;
  let guard: AuthGuard;

  const ADMIN: Principal = {
    userId: '11111111-1111-4111-8111-111111111111',
    email: 'admin@taxflow.example',
    fullName: 'Doruntina Hoxha',
    sessionId: 'admin-session',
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

  const config = {
    values: {
      jwt: { accessSecret: 'access-secret', refreshSecret: 'refresh-secret', accessTtlSeconds: 900, refreshTtlSeconds: 86_400 },
      security: { bcryptRounds: 4, maxLoginAttempts: 5, lockoutMinutes: 15 },
      database: { driver: 'pglite' },
    },
  } as unknown as ConfigService;

  const storage = { purgeTenant: async () => ({ removedFiles: 0, removedBytes: 0 }) } as unknown as StorageService;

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

    const audit = new AuditService(database);
    const jwt = new JwtService();
    auth = new AuthService(database, jwt, audit, config);
    platform = new PlatformService(database, audit, config, storage);
    guard = new AuthGuard(new Reflector(), jwt, auth, database, config);

    await db.query(`insert into tenants (id, type, legal_name) values ($1, 'INSTITUTION', 'TAXFLOW AI Operations')`, [
      ADMIN.tenantId,
    ]);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  /** A corporate registered by the administrator, as the console does it. */
  const provisionCorporate = async (email = 'arta@arta-retail.example') => {
    const created = await platform.create(
      {
        legalName: 'Arta Retail SH.P.K.',
        type: 'BUSINESS',
        nui: '811111111',
        owner: { fullName: 'Arta Krasniqi', email },
        meta: {},
      } as never,
      ADMIN,
    );
    return { created, email, password: created.owner.temporaryPassword! };
  };

  it('flags an account the administrator created, and hands over a temporary password', async () => {
    const { created, email, password } = await provisionCorporate();

    expect(created.owner.mustChangePassword).toBe(true);
    expect(password).toMatch(/^(?=.*[A-Za-z])(?=.*\d).{12,}$/);

    const row = await db.query<{ must_change_password: boolean; password_changed_at: string | null }>(
      'select must_change_password, password_changed_at from users where lower(email) = $1',
      [email],
    );
    expect(row.rows[0]).toMatchObject({ must_change_password: true, password_changed_at: null });

    // Signing in works — the flag is a gate on what comes next, not a lockout.
    const session = await auth.login({ email, password, meta: {} });
    expect(session.user.mustChangePassword).toBe(true);
  });

  it('does not flag a self-registered account, which chose its own password', async () => {
    const registered = await auth.register({
      email: 'besnik@example.com',
      password: 'Kalon-Fjala-123',
      fullName: 'Besnik Gashi',
      accountType: 'BUSINESS',
      legalName: 'Besnik Gashi SH.P.K.',
      meta: {},
    });
    expect(registered.user.mustChangePassword).toBe(false);
  });

  it('serves nothing but the password change until the password is replaced', async () => {
    const { email, password } = await provisionCorporate();
    const session = await auth.login({ email, password, meta: {} });

    const request = {
      headers: { authorization: `Bearer ${session.accessToken}` },
      ip: '127.0.0.1',
      method: 'GET',
      url: '/v1/documents',
      body: {},
    };
    const context = (handler: () => void): ExecutionContext =>
      ({
        getHandler: () => handler,
        getClass: () => class {},
        switchToHttp: () => ({ getRequest: () => request }),
      }) as unknown as ExecutionContext;

    const otherRoute = () => {};
    await expect(guard.canActivate(context(otherRoute))).rejects.toThrow(/Set a new password/i);

    // The routes needed to get out of the gate are allowed through.
    const allowRoute = () => {};
    Reflect.defineMetadata(ALLOW_PENDING_PASSWORD, true, allowRoute);
    await expect(guard.canActivate(context(allowRoute))).resolves.toBe(true);
  });

  it('lets the owner set a new password without repeating the temporary one', async () => {
    const { email, password } = await provisionCorporate();
    const session = await auth.login({ email, password, meta: {} });
    const ids = { userId: session.user.id, sessionId: (await currentSessionId(db, email))! };

    // The gate sends only the new password: login already proved the temporary
    // credential, and the owner may not even have it written down.
    const result = await auth.changePassword({ ...ids, newPassword: 'Kalon-Fjala-456' });
    expect(result.changed).toBe(true);

    const row = await db.query<{ must_change_password: boolean }>(
      'select must_change_password from users where lower(email) = $1',
      [email],
    );
    expect(row.rows[0].must_change_password).toBe(false);
  });

  it('ignores a current password that a stale client still sends on the first sign-in', async () => {
    const { email, password } = await provisionCorporate();
    const session = await auth.login({ email, password, meta: {} });
    const ids = { userId: session.user.id, sessionId: (await currentSessionId(db, email))! };

    // The temporary password is not asked for on this screen any more. A build
    // that still posts the field — or a password manager that fills it — must not
    // be able to block the owner, and a wrong value must not be treated as an
    // attempt on the account's credential.
    await expect(
      auth.changePassword({ ...ids, currentPassword: 'whatever-was-on-screen', newPassword: 'Kalon-Fjala-789' }),
    ).resolves.toEqual({ changed: true });

    const row = await db.query<{ must_change_password: boolean }>(
      'select must_change_password from users where lower(email) = $1',
      [email],
    );
    expect(row.rows[0].must_change_password).toBe(false);
  });

  it('still refuses a weak or unchanged new password on the first sign-in', async () => {
    const { email, password } = await provisionCorporate();
    const session = await auth.login({ email, password, meta: {} });
    const ids = { userId: session.user.id, sessionId: (await currentSessionId(db, email))! };

    await expect(auth.changePassword({ ...ids, newPassword: 'short' })).rejects.toThrow(/at least 12 characters/i);

    // Reusing the temporary password would leave the handed-over credential in
    // place, so the change is refused even though it is not asked for again.
    await expect(auth.changePassword({ ...ids, newPassword: password })).rejects.toThrow(
      /differs from the current one/i,
    );

    // Nothing changed, so the gate is still closed.
    const row = await db.query<{ must_change_password: boolean }>(
      'select must_change_password from users where lower(email) = $1',
      [email],
    );
    expect(row.rows[0].must_change_password).toBe(true);
  });

  it('still requires the current password once the first sign-in is done', async () => {
    const { email, password } = await provisionCorporate();
    const session = await auth.login({ email, password, meta: {} });
    const ids = { userId: session.user.id, sessionId: (await currentSessionId(db, email))! };
    await auth.changePassword({ ...ids, newPassword: 'Fjala-Ime-E-Re-2027' });

    await expect(auth.changePassword({ ...ids, newPassword: 'Tjeter-Fjala-2027' })).rejects.toThrow(
      /current password/i,
    );
    await expect(
      auth.changePassword({ ...ids, currentPassword: 'not-my-password', newPassword: 'Tjeter-Fjala-2027' }),
    ).rejects.toThrow(/current password is not correct/i);
    await auth.changePassword({
      ...ids,
      currentPassword: 'Fjala-Ime-E-Re-2027',
      newPassword: 'Tjeter-Fjala-2027',
    });
  });

  it('clears the flag, keeps the current session and signs out the others', async () => {
    const { email, password } = await provisionCorporate();
    const first = await auth.login({ email, password, meta: { userAgent: 'laptop' } });
    const second = await auth.login({ email, password, meta: { userAgent: 'phone' } });

    const sessionId = (await currentSessionId(db, email, 'phone'))!;
    const result = await auth.changePassword({
      userId: second.user.id,
      sessionId,
      newPassword: 'Fjala-Ime-E-Re-2027',
    });
    expect(result.changed).toBe(true);

    const user = await db.query<{ must_change_password: boolean; password_changed_at: string | null }>(
      'select must_change_password, password_changed_at from users where lower(email) = $1',
      [email],
    );
    expect(user.rows[0].must_change_password).toBe(false);
    expect(user.rows[0].password_changed_at).not.toBeNull();

    // The session that made the change survives; the one opened earlier does not.
    const live = await db.query<{ id: string; revoked_at: string | null }>(
      `select s.id, s.revoked_at from sessions s join users u on u.id = s.user_id where lower(u.email) = $1`,
      [email],
    );
    const byId = new Map(live.rows.map((row) => [row.id, row.revoked_at]));
    expect(byId.get(sessionId)).toBeNull();
    expect(byId.get((await currentSessionId(db, email, 'laptop'))!)).not.toBeNull();
    expect(first.user.mustChangePassword).toBe(true);

    // The old password is dead, the new one works and is no longer pending.
    await expect(auth.login({ email, password, meta: {} })).rejects.toThrow(/incorrect/i);
    const again = await auth.login({ email, password: 'Fjala-Ime-E-Re-2027', meta: {} });
    expect(again.user.mustChangePassword).toBe(false);
  });

  it('audits the first sign-in change, and a failed change after it', async () => {
    const { email, password } = await provisionCorporate();
    const session = await auth.login({ email, password, meta: {} });
    const sessionId = (await currentSessionId(db, email))!;

    await auth.changePassword({ userId: session.user.id, sessionId, newPassword: 'Fjala-Ime-E-Re-2027' });
    // Once the flag is cleared the current password is required again, and a
    // wrong one is still written to the audit chain.
    await auth
      .changePassword({ userId: session.user.id, sessionId, currentPassword: 'wrong', newPassword: 'Tjeter-Fjala-2027' })
      .catch(() => undefined);

    const rows = await db.query<{ action: string; after: Record<string, unknown> }>(
      `select action, after from audit_log where action like 'auth.password.%' order by seq`,
    );
    expect(rows.rows.map((row) => row.action)).toEqual(['auth.password.changed', 'auth.password.change_failed']);
    expect(rows.rows[0].after).toMatchObject({ firstSignIn: true, otherSessionsRevoked: true });
  });
});

/** The session id behind a fresh login, read back from the database for clarity. */
async function currentSessionId(db: PGlite, email: string, userAgent?: string): Promise<string | null> {
  const rows = await db.query<{ id: string }>(
    `select s.id from sessions s join users u on u.id = s.user_id
      where lower(u.email) = $1 and s.revoked_at is null
      ${userAgent ? 'and s.user_agent = $2' : ''}
      order by s.created_at desc limit 1`,
    userAgent ? [email, userAgent] : [email],
  );
  return rows.rows[0]?.id ?? null;
}
