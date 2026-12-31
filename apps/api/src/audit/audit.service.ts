import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../db/database.service';

export interface AuditEntry {
  tenantId?: string | null;
  actorId?: string | null;
  actorKind?: 'USER' | 'SYSTEM' | 'INTEGRATION' | 'INSTITUTION';
  actorEmail?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  outcome?: 'SUCCESS' | 'FAILURE' | 'DENIED';
}

/**
 * Append-only audit trail with a hash chain. Each row commits inside the
 * caller's transaction, so a mutation cannot survive without its audit record.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(private readonly db: DatabaseService) {}

  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.db.tx(async (client) => {
        // The chain only stays a chain if writers agree on the head. The lock is
        // held until the surrounding transaction commits (pg advisory xact lock),
        // so a concurrent writer waits instead of forking the chain.
        await client.query('select pg_advisory_xact_lock(844127)');

        const head = await client.query<{ hash: string | null }>(
          'select hash from audit_log order by seq desc limit 1',
        );
        const prevHash = head[0]?.hash ?? null;

        const body = {
          t: entry.tenantId ?? null,
          a: entry.actorId ?? null,
          k: entry.actorKind ?? 'USER',
          ac: entry.action,
          et: entry.entityType ?? null,
          eid: entry.entityId ?? null,
          o: entry.outcome ?? 'SUCCESS',
          at: new Date().toISOString(),
        };
        const serialised = JSON.stringify(body);
        const hash = createHash('sha256').update(`${prevHash ?? ''}|${serialised}`).digest('hex');

        await client.query(
          `insert into audit_log
            (tenant_id, actor_id, actor_kind, actor_email, action, entity_type, entity_id,
             before, after, ip, user_agent, request_id, outcome, prev_hash, hash, body)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
          [
            entry.tenantId ?? null,
            entry.actorId ?? null,
            entry.actorKind ?? 'USER',
            entry.actorEmail ?? null,
            entry.action,
            entry.entityType ?? null,
            entry.entityId ?? null,
            entry.before === undefined ? null : JSON.stringify(entry.before),
            entry.after === undefined ? null : JSON.stringify(entry.after),
            entry.ip ?? null,
            entry.userAgent ?? null,
            entry.requestId ?? null,
            entry.outcome ?? 'SUCCESS',
            prevHash,
            hash,
            serialised,
          ],
        );
      });
    } catch (err) {
      // An audit failure must never be silent: log loudly and rethrow so the
      // surrounding transaction rolls back.
      this.logger.error(`AUDIT WRITE FAILED for ${entry.action}: ${(err as Error).message}`);
      throw err;
    }
  }

  async list(params: {
    tenantId: string;
    limit: number;
    entityType?: string;
    action?: string;
  }): Promise<Record<string, unknown>[]> {
    const filters: string[] = ['tenant_id = $1'];
    const values: unknown[] = [params.tenantId];
    if (params.entityType) {
      values.push(params.entityType);
      filters.push(`entity_type = $${values.length}`);
    }
    if (params.action) {
      values.push(params.action);
      filters.push(`action = $${values.length}`);
    }
    values.push(Math.min(params.limit, 200));
    return this.db.query(
      `select id, actor_id, actor_kind, actor_email, action, entity_type, entity_id,
              outcome, ip, request_id, created_at
         from audit_log
        where ${filters.join(' and ')}
        order by created_at desc
        limit $${values.length}`,
      values,
    );
  }

  /**
   * Verifies the hash chain in insertion order.
   *
   * The chain itself is global, but a caller may only be told about their own
   * records: we always walk every row (otherwise a neighbour from another tenant
   * would look like corruption), and report a break only when it belongs to the
   * requested tenant. `checked` counts that tenant's rows.
   *
   * Rows written before migration 003 have no stored payload; their linkage is
   * still checked, but the digest can only be recomputed when one exists.
   */
  async verifyChain(tenantId: string | null): Promise<{
    valid: boolean;
    checked: number;
    recomputed: number;
    brokenAt?: string;
  }> {
    const rows = await this.db.query<{
      id: string;
      tenant_id: string | null;
      prev_hash: string | null;
      hash: string | null;
      body: string | null;
    }>('select id, tenant_id, prev_hash, hash, body from audit_log order by seq asc');

    let previous: string | null = null;
    let checked = 0;
    let recomputed = 0;
    let brokenAt: string | undefined;

    for (const row of rows) {
      const mine = tenantId === null || row.tenant_id === tenantId;
      const linked = row.prev_hash === previous;
      let intact = linked;
      if (linked && row.body) {
        const digest: string = createHash('sha256').update(`${row.prev_hash ?? ''}|${row.body}`).digest('hex');
        intact = digest === row.hash;
      }

      if (mine) {
        checked += 1;
        if (intact && row.body) recomputed += 1;
        if (!intact && brokenAt === undefined) brokenAt = row.id;
      }

      previous = row.hash;
    }

    return brokenAt ? { valid: false, checked, recomputed, brokenAt } : { valid: true, checked, recomputed };
  }
}
