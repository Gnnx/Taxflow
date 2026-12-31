import { describe, expect, it } from 'vitest';
import { round2, toAmount, toRate, formatMoney } from '../src/common/money';
import { daysBetween, formatDateFor, isoDate, monthEndIso, monthStartIso, parseIsoDate } from '../src/common/dates';
import { collectNumbers, normalizeNumericToken, ungroundedNumbers } from '../src/assistant/grounding';
import { RuleSet } from '../src/tax/engine/ruleset';
import { ruleSet } from './helpers';

describe('money', () => {
  it('rounds half-up at 2 decimals', () => {
    expect(round2(2.005)).toBe(2.01);
    expect(round2(1.0049)).toBe(1);
    expect(round2(-1.005)).toBe(-1.01);
  });

  it('parses driver strings without float drift', () => {
    expect(toAmount('1240.00')).toBe(1240);
    expect(toAmount(null)).toBe(0);
    expect(toAmount(3)).toBe(3);
  });

  it('keeps rate precision that amount rounding would destroy', () => {
    expect(toAmount(0.002)).toBe(0);
    expect(toRate(0.002)).toBe(0.002);
    expect(toRate('0.000150')).toBe(0.00015);
  });

  it('formats money for both locales', () => {
    expect(formatMoney(1240, 'en')).toBe('€1,240.00');
    expect(formatMoney(1240, 'sq')).toBe('€1.240,00');
  });
});

describe('dates', () => {
  it('accepts plain dates and full timestamps', () => {
    expect(isoDate(parseIsoDate('2026-11-01'))).toBe('2026-11-01');
    expect(isoDate(parseIsoDate('2026-11-01T00:00:00.000Z'))).toBe('2026-11-01');
  });

  it('rejects nonsense instead of silently returning Invalid Date', () => {
    expect(() => parseIsoDate('2026-11-01T00:00:00Z extra')).toThrow();
  });

  it('computes month boundaries', () => {
    expect(monthStartIso(2026, 2)).toBe('2026-02-01');
    expect(monthEndIso(2028, 2)).toBe('2028-02-29');
    expect(monthEndIso(2026, 12)).toBe('2026-12-31');
  });

  it('counts days across a leap day', () => {
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
  });

  it('formats dates per locale', () => {
    expect(formatDateFor('2026-11-30', 'en')).toBe('30/11/2026');
    expect(formatDateFor('2026-11-30', 'sq')).toBe('30.11.2026');
    expect(formatDateFor('2026-11-30T00:00:00.000Z', 'sq')).toBe('30.11.2026');
  });
});

describe('rule set', () => {
  it('fails loudly on a missing rule instead of assuming a rate', () => {
    expect(() => ruleSet().rule('VAT_RATE_THAT_DOES_NOT_EXIST')).toThrow(/not present in rule pack/i);
  });

  it('returns 0% for categories without a statutory rate', () => {
    expect(ruleSet().vatRateForCategory('EXEMPT')).toBe(0);
  });

  it('sorts brackets ascending by upper bound', () => {
    const brackets = ruleSet().brackets('PIT_MONTHLY_BRACKETS');
    expect(brackets[0].upTo).toBe(160);
    expect(brackets.at(-1)?.upTo).toBeNull();
  });

  it('exposes verification status for every cited rule', () => {
    const citations = ruleSet().citations(['VAT_STANDARD_RATE', 'VAT_FILING_DEADLINE']);
    expect(citations.map((c) => c.verification)).toEqual(['LEGALLY_VERIFIED', 'PENDING_REVIEW']);
  });

  it('throws when a pack is constructed without rules', () => {
    const empty = new RuleSet({
      id: 'x',
      jurisdiction: 'XK',
      version: '0',
      title: 'empty',
      effectiveFrom: '2026-01-01',
      effectiveTo: null,
      status: 'ACTIVE',
      verification: 'DRAFT_UNVERIFIED',
      hash: 'h',
      rules: [],
    });
    expect(() => empty.rate('VAT_STANDARD_RATE')).toThrow();
  });
});

describe('assistant grounding', () => {
  const context = {
    position: { revenueYtd: 62_183.32, expensesYtd: 20_186.76 },
    obligations: [{ balance: 4_629.12, dueDate: '2026-12-20' }],
  };
  const allowed = collectNumbers(context);

  it('collects every number the tools returned', () => {
    expect(allowed.has('62183.32')).toBe(true);
    expect(allowed.has('4629.12')).toBe(true);
    expect(allowed.has('2026')).toBe(true);
  });

  it('accepts an answer built only from tool figures', () => {
    expect(ungroundedNumbers('You owe €4,629.12 by 20 December 2026.', allowed)).toEqual([]);
  });

  it('rejects an invented figure', () => {
    expect(ungroundedNumbers('You owe €9,999.00 in total.', allowed)).toEqual(['9,999.00']);
  });

  it('understands European and US thousands separators', () => {
    expect(normalizeNumericToken('5.599,83')).toBe('5599.83');
    expect(normalizeNumericToken('4,629.12')).toBe('4629.12');
    expect(normalizeNumericToken('1.240')).toBe('1240');
    expect(normalizeNumericToken('199,90')).toBe('199.90');
    expect(ungroundedNumbers('You owe €5.599,83 in total.', new Set(['5599.83']))).toEqual([]);
  });

  it('does not treat years, dates or percentages as invented numbers', () => {
    expect(ungroundedNumbers('For 2026 the standard rate is 18% and the deadline falls on day 20.', allowed)).toEqual([]);
    expect(ungroundedNumbers('Afati është 31.10.2026 dhe 20.12.2026.', allowed)).toEqual([]);
  });
});
