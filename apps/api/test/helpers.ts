import { RULE_PACK } from '../src/seed/reference-data';
import { RuleSet } from '../src/tax/engine/ruleset';
import { RulePack } from '../src/tax/engine/types';

/** The seeded 2026.1 pack, wrapped exactly as RulesService would wrap it. */
export function pack(): RulePack {
  return {
    ...(RULE_PACK as unknown as Omit<RulePack, 'id' | 'status' | 'hash'>),
    id: 'test-pack',
    status: 'ACTIVE',
    hash: 'test-hash',
  } as RulePack;
}

export function ruleSet(): RuleSet {
  return new RuleSet(pack());
}

export const PERIOD = { periodStart: '2026-11-01', periodEnd: '2026-11-30' };
