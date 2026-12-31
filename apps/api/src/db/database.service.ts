import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { CONFIG, ConfigService } from '../config/config.service';
import { MIGRATIONS } from './migrations';

/** Minimal, driver-agnostic SQL surface used across the domain. */
export interface SqlClient {
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<T[]>;
}

const PG_TYPE_DATE = 1082;

interface FieldMeta { name: string; dataTypeID?: number }

/**
 * Dates are normalised so every driver returns the same JSON: `YYYY-MM-DD` for
 * DATE columns and a full ISO timestamp for TIMESTAMP/TIMESTAMPTZ columns.
 */
function normalizeRows<T>(rows: unknown[], fields?: FieldMeta[]): T[] {
  const dateColumns = new Set(
    (fields ?? []).filter((f) => f.dataTypeID === PG_TYPE_DATE).map((f) => f.name),
  );
  return rows.map((row) => {
    if (!row || typeof row !== 'object') return row as T;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
      if (value instanceof Date) {
        out[key] = dateColumns.has(key) ? value.toISOString().slice(0, 10) : value.toISOString();
      } else {
        out[key] = value;
      }
    }
    return out as T;
  });
}

type PgLike = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; fields?: FieldMeta[] }>;
};

class PgClientAdapter implements SqlClient {
  constructor(private readonly client: PgLike) {}
  async query<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    try {
      const res = await this.client.query(sql, params as unknown[]);
      return normalizeRows<T>(res.rows ?? [], res.fields);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`TX query failed: ${(err as Error).message} | sql=${sql.replace(/\s+/g, ' ').slice(0, 500)} | params=${JSON.stringify(params).slice(0, 800)}`);
      throw err;
    }
  }
}

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy, SqlClient {
  private readonly logger = new Logger('Database');
  private pglite: any | null = null;
  private pool: any | null = null;
  private readonly als = new AsyncLocalStorage<SqlClient>();

  constructor(@Inject(CONFIG) private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    await this.connect();
    await this.runMigrations();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pglite) await this.pglite.close();
    if (this.pool) await this.pool.end();
  }

  private async connect(): Promise<void> {
    const cfg = this.config.values.database;
    if (cfg.driver === 'postgres') {
      if (!cfg.url) throw new Error('DATABASE_URL is required when DATABASE_DRIVER=postgres');
      const { Pool } = require('pg');
      this.pool = new Pool({ connectionString: cfg.url, max: 20, idleTimeoutMillis: 30_000 });
      await this.pool.query('select 1');
      this.logger.log('Connected to PostgreSQL');
      return;
    }
    const { PGlite } = require('@electric-sql/pglite');
    const fs = require('node:fs');
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    this.pglite = await PGlite.create({ dataDir: cfg.dataDir });
    this.logger.log(`Connected to embedded PostgreSQL (PGlite) at ${cfg.dataDir}`);
  }

  /** Execute on the ambient transaction client when inside `tx()`, otherwise the pool. */
  async query<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    const ambient = this.als.getStore();
    if (ambient) return ambient.query<T>(sql, params);
    try {
      if (this.pglite) {
        const res = await this.pglite.query(sql, params as unknown[]);
        return normalizeRows<T>(res.rows ?? [], res.fields);
      }
      const res = await this.pool.query(sql, params as unknown[]);
      return normalizeRows<T>(res.rows ?? [], res.fields);
    } catch (err) {
      this.logger.error(
        `Query failed: ${(err as Error).message} | sql=${sql.replace(/\s+/g, ' ').slice(0, 400)} | params=${JSON.stringify(params).slice(0, 600)}`,
      );
      throw err;
    }
  }

  async one<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async many<T = Record<string, unknown>>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    return this.query<T>(sql, params);
  }

  /** Scalar helper for count/sum queries. */
  async scalar<T = number>(sql: string, params: readonly unknown[] = []): Promise<T | null> {
    const row = await this.one<Record<string, T>>(sql, params);
    if (!row) return null;
    const values = Object.values(row);
    return (values[0] ?? null) as T | null;
  }

  /**
   * Run a unit of work atomically. Nested calls join the outer transaction so
   * composite operations (document approval → ledger → audit) commit together.
   */
  async tx<T>(fn: (client: SqlClient) => Promise<T>): Promise<T> {
    if (this.als.getStore()) return fn(this.als.getStore() as SqlClient);

    if (this.pglite) {
      let out!: T;
      await this.pglite.transaction(async (tx: PgLike) => {
        out = await this.als.run(new PgClientAdapter(tx), () => fn(new PgClientAdapter(tx)));
      });
      return out;
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const adapter = new PgClientAdapter(client);
      const out = await this.als.run(adapter, () => fn(adapter));
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async exec(sql: string): Promise<void> {
    if (this.pglite) {
      await this.pglite.exec(sql);
      return;
    }
    await this.pool.query(sql);
  }

  private async runMigrations(): Promise<void> {
    await this.exec(`
      create table if not exists schema_migrations (
        version text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      );
    `);

    const applied = await this.query<{ version: string; checksum: string }>(
      'select version, checksum from schema_migrations',
    );
    const appliedMap = new Map(applied.map((r) => [r.version, r.checksum]));

    for (const migration of MIGRATIONS) {
      const checksum = createHash('sha256').update(migration.sql).digest('hex');
      const prior = appliedMap.get(migration.id);
      if (prior) {
        if (prior !== checksum) {
          throw new Error(
            `Migration ${migration.id} checksum mismatch — schema was modified after being applied. Create a new migration instead.`,
          );
        }
        continue;
      }
      const started = Date.now();
      await this.exec('BEGIN');
      try {
        await this.exec(migration.sql);
        await this.query('insert into schema_migrations (version, checksum) values ($1, $2)', [
          migration.id,
          checksum,
        ]);
        await this.exec('COMMIT');
        this.logger.log(`Applied migration ${migration.id} in ${Date.now() - started}ms`);
      } catch (err) {
        await this.exec('ROLLBACK');
        throw new Error(`Migration ${migration.id} failed: ${(err as Error).message}`);
      }
    }
  }
}
