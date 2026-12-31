import { AppError } from '../../common/errors';
import { parseIsoDate } from '../../common/dates';
import { Bracket, DeadlineRule, RulePack, TaxRule, Verification } from './types';

/**
 * Typed, fail-fast accessor over a rule pack. A missing rule is a hard error —
 * the engine never silently assumes a rate.
 */
export class RuleSet {
  private readonly byCode: Map<string, TaxRule>;

  constructor(readonly pack: RulePack) {
    this.byCode = new Map(pack.rules.map((r) => [r.code, r]));
  }

  has(code: string): boolean {
    return this.byCode.has(code);
  }

  rule(code: string): TaxRule {
    const rule = this.byCode.get(code);
    if (!rule) {
      throw AppError.internal('RULE_MISSING', `Rule ${code} is not present in rule pack ${this.pack.version}`);
    }
    return rule;
  }

  rate(code: string): number {
    const params = this.rule(code).params as { rate?: number; rates?: Record<string, number> };
    if (typeof params.rate !== 'number') {
      throw AppError.internal('RULE_MALFORMED', `Rule ${code} does not define a numeric rate`);
    }
    return params.rate;
  }

  /** Rate selection for VAT categories, defaulting to the standard rate. */
  vatRateForCategory(category: string): number {
    if (category === 'STANDARD') return this.rate('VAT_STANDARD_RATE');
    if (category === 'REDUCED') return this.rate('VAT_REDUCED_RATE');
    return 0;
  }

  brackets(code: string): Bracket[] {
    const params = this.rule(code).params as { brackets?: Bracket[] };
    if (!Array.isArray(params.brackets) || params.brackets.length === 0) {
      throw AppError.internal('RULE_MALFORMED', `Rule ${code} does not define brackets`);
    }
    return [...params.brackets].sort((a, b) => (a.upTo ?? Number.MAX_SAFE_INTEGER) - (b.upTo ?? Number.MAX_SAFE_INTEGER));
  }

  number(code: string, key = 'value'): number {
    const params = this.rule(code).params as Record<string, unknown>;
    const value = params[key];
    if (typeof value !== 'number') {
      throw AppError.internal('RULE_MALFORMED', `Rule ${code} does not define ${key}`);
    }
    return value;
  }

  deadline(code: string): DeadlineRule {
    return this.rule(code).params as unknown as DeadlineRule;
  }

  verificationOf(code: string): Verification {
    return this.rule(code).verification;
  }

  /** All rules referenced by a computation, for the citation block. */
  citations(codes: string[]) {
    return [...new Set(codes)].map((code) => {
      const rule = this.rule(code);
      return {
        code: rule.code,
        legalReference: rule.legalReference,
        description: rule.description,
        verification: rule.verification,
      };
    });
  }
}

/** Applies progressive brackets to a base, returning the tax and the slices. */
export function applyBrackets(
  base: number,
  brackets: Bracket[],
): { tax: number; slices: { from: number; to: number | null; rate: number; taxable: number; tax: number }[] } {
  let remaining = Math.max(0, base);
  let previousBound = 0;
  let tax = 0;
  const slices: { from: number; to: number | null; rate: number; taxable: number; tax: number }[] = [];

  for (const bracket of brackets) {
    if (remaining <= 0) break;
    const width = bracket.upTo === null ? remaining : Math.max(0, bracket.upTo - previousBound);
    const taxable = Math.min(remaining, width);
    const sliceTax = Math.round((taxable * bracket.rate + Number.EPSILON) * 100) / 100;
    slices.push({ from: previousBound, to: bracket.upTo, rate: bracket.rate, taxable, tax: sliceTax });
    tax += sliceTax;
    remaining -= taxable;
    if (bracket.upTo !== null) previousBound = bracket.upTo;
  }

  return { tax: Math.round((tax + Number.EPSILON) * 100) / 100, slices };
}

/** Resolves the statutory due date for a period end. */
export function dueDateFor(rule: DeadlineRule, periodEnd: string): Date {
  const end = parseIsoDate(periodEnd);

  if (rule.frequency === 'MONTHLY') {
    const day = rule.dayOfFollowingMonth ?? 20;
    const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, day));
    return d;
  }
  if (rule.frequency === 'ANNUAL') {
    const d = new Date(Date.UTC(end.getUTCFullYear() + 1, (rule.month ?? 3) - 1, rule.day ?? 31));
    return d;
  }
  const year = end.getUTCFullYear();
  const dates = (rule.dates ?? [{ month: 6, day: 30 }]).map(
    (entry) => new Date(Date.UTC(year, entry.month - 1, entry.day)),
  );
  const future = dates.find((d) => d > end);
  return future ?? dates[dates.length - 1];
}

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
