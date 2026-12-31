import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/errors';
import { RuleSet } from '../tax/engine/ruleset';
import { RulePack, TaxRule } from '../tax/engine/types';

interface PackRow {
  id: string;
  jurisdiction: string;
  version: string;
  title: string;
  effective_from: string;
  effective_to: string | null;
  status: RulePack['status'];
  verification: RulePack['verification'];
  hash: string;
}

interface RuleRow {
  rule_pack_id: string;
  code: string;
  tax_type: TaxRule['taxType'];
  kind: TaxRule['kind'];
  params: Record<string, unknown>;
  legal_reference: string;
  description: string;
  verification: TaxRule['verification'];
  notes: string | null;
}

@Injectable()
export class RulesService {
  private readonly logger = new Logger('Rules');
  private cache = new Map<string, { pack: RulePack; loadedAt: number }>();
  private readonly ttlMs = 60_000;

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  private toPack(row: PackRow, rules: TaxRule[]): RulePack {
    return {
      id: row.id,
      jurisdiction: row.jurisdiction,
      version: row.version,
      title: row.title,
      effectiveFrom: row.effective_from,
      effectiveTo: row.effective_to,
      status: row.status,
      verification: row.verification,
      hash: row.hash,
      rules,
    };
  }

  async loadById(id: string): Promise<RulePack> {
    const row = await this.db.one<PackRow>('select * from rule_packs where id = $1', [id]);
    if (!row) throw AppError.notFound('RULE_PACK_NOT_FOUND', 'Rule pack not found');
    const rules = await this.db.query<RuleRow>('select * from tax_rules where rule_pack_id = $1 order by code', [id]);
    return this.toPack(
      row,
      rules.map((r) => ({
        code: r.code,
        taxType: r.tax_type,
        kind: r.kind,
        params: r.params,
        legalReference: r.legal_reference,
        description: r.description,
        verification: r.verification,
      })),
    );
  }

  /**
   * Resolve the pack in force for a period. Date-effective, never "latest".
   */
  async resolveForDate(jurisdiction: string, atDate: string): Promise<RuleSet> {
    const cacheKey = `${jurisdiction}:${atDate}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.loadedAt < this.ttlMs) return new RuleSet(cached.pack);

    const row = await this.db.one<PackRow>(
      `select * from rule_packs
        where jurisdiction = $1 and status = 'ACTIVE'
          and effective_from <= $2::date
          and (effective_to is null or effective_to >= $2::date)
        order by effective_from desc
        limit 1`,
      [jurisdiction, atDate],
    );
    if (!row) {
      throw AppError.unprocessable(
        'RULE_PACK_NOT_FOUND',
        `No active rule pack covers ${jurisdiction} for ${atDate}. A tax specialist must publish one before calculations can run.`,
      );
    }
    const pack = await this.loadById(row.id);
    this.cache.set(cacheKey, { pack, loadedAt: Date.now() });
    return new RuleSet(pack);
  }

  async activeForToday(jurisdiction = 'XK'): Promise<RuleSet> {
    return this.resolveForDate(jurisdiction, new Date().toISOString().slice(0, 10));
  }

  async list(): Promise<Array<PackRow & { ruleCount: number }>> {
    return this.db.query(
      `select p.id, p.jurisdiction, p.version, p.title, p.effective_from, p.effective_to,
              p.status, p.verification, p.hash, p.legal_refs, p.notes, p.created_at,
              (select count(*)::int from tax_rules r where r.rule_pack_id = p.id) as rule_count
         from rule_packs p
        order by p.effective_from desc, p.version desc`,
    );
  }

  async rulesForPack(packId: string): Promise<RuleRow[]> {
    return this.db.query<RuleRow>('select * from tax_rules where rule_pack_id = $1 order by tax_type, code', [packId]);
  }

  /** Publishing is a two-person operation in production; the guard lives in the controller. */
  async publish(packId: string, actorId: string, requestId?: string): Promise<void> {
    const pack = await this.db.one<PackRow>('select * from rule_packs where id = $1', [packId]);
    if (!pack) throw AppError.notFound('RULE_PACK_NOT_FOUND');

    const unverified = await this.db.query<{ code: string }>(
      `select code from tax_rules where rule_pack_id = $1 and verification <> 'LEGALLY_VERIFIED'`,
      [packId],
    );

    await this.db.tx(async () => {
      await this.db.query(
        `update rule_packs set status = 'RETIRED'
          where jurisdiction = $1 and status = 'ACTIVE' and id <> $2`,
        [pack.jurisdiction, packId],
      );
      await this.db.query(`update rule_packs set status = 'ACTIVE', published_by = $2 where id = $1`, [packId, actorId]);
      await this.audit.record({
        actorId,
        action: 'rulepack.published',
        entityType: 'rule_pack',
        entityId: packId,
        after: { version: pack.version, unverifiedRules: unverified.map((u) => u.code) },
        requestId,
      });
    });
    this.cache.clear();
    if (unverified.length) {
      this.logger.warn(`Pack ${pack.version} published with ${unverified.length} unverified rules: ${unverified.map((u) => u.code).join(', ')}`);
    }
  }
}
