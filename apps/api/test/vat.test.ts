import { describe, expect, it } from 'vitest';
import { computeVat } from '../src/tax/engine/kernel';
import { PERIOD, ruleSet } from './helpers';

/**
 * The worked example from docs/06-TAX-ENGINE.md §5 is the acceptance benchmark:
 * sales €10,000 at 18% and €2,000 at 8%, deductible purchases €4,000 at 18%,
 * €500 representation (non-deductible) → €1,240.00 net payable.
 */
describe('VAT kernel — documented worked example', () => {
  const result = computeVat(ruleSet(), {
    ...PERIOD,
    sales: [
      { net: 10_000, category: 'STANDARD' },
      { net: 2_000, category: 'REDUCED' },
    ],
    purchases: [
      { net: 4_000, category: 'STANDARD', vatAmount: 720, description: 'Supplier invoices', deductible: true },
      { net: 500, category: 'STANDARD', vatAmount: 90, description: 'Client dinner', deductible: false },
    ],
  });

  it('computes output VAT at both rates', () => {
    expect(result.meta?.outputVat).toBe(1_960);
  });

  it('credits only deductible input VAT', () => {
    expect(result.meta?.inputVat).toBe(720);
  });

  it('reports blocked input VAT without crediting it', () => {
    expect(result.meta?.blockedVat).toBe(90);
    expect(result.meta?.blockedBase).toBe(500);
  });

  it('arrives at the documented €1,240.00 payable', () => {
    expect(result.totalDue).toBe(1_240);
    expect(result.meta?.netPosition).toBe(1_240);
  });

  it('dates the return on the 20th of the following month', () => {
    expect(result.dueDate).toBe('2026-12-20');
  });

  it('cites the rules it actually used', () => {
    const codes = result.citations.map((c) => c.code);
    expect(codes).toContain('VAT_STANDARD_RATE');
    expect(codes).toContain('VAT_REDUCED_RATE');
    expect(codes).toContain('VAT_FILING_DEADLINE');
    expect(result.rulePackVersion).toBe('2026.1');
  });

  it('keeps Σ lines consistent with the total', () => {
    const sum = result.lines.reduce((acc, line) => acc + line.amount, 0);
    expect(Number(sum.toFixed(2))).toBe(1_240);
  });

  it('recomputes every step from its own expression', () => {
    for (const step of result.steps) {
      const match = step.expression?.match(/^([\d.]+) × ([\d.]+)% = €([\d.]+)$/);
      if (!match) continue;
      const [, base, rate, amount] = match;
      expect(Number((Number(base) * (Number(rate) / 100)).toFixed(2))).toBe(Number(amount));
    }
  });
});

describe('VAT kernel — edge cases', () => {
  it('carries a credit forward instead of producing a negative liability', () => {
    const result = computeVat(ruleSet(), {
      ...PERIOD,
      sales: [],
      purchases: [{ net: 1_000, category: 'STANDARD', vatAmount: 180, deductible: true }],
    });
    expect(result.totalDue).toBe(0);
    expect(result.meta?.creditCarriedForward).toBe(180);
    expect(result.warnings.join(' ')).toMatch(/credit/i);
  });

  it('warns when a period has no purchase documents', () => {
    const result = computeVat(ruleSet(), {
      ...PERIOD,
      sales: [{ net: 100, category: 'STANDARD' }],
      purchases: [],
    });
    expect(result.warnings.join(' ')).toMatch(/no purchase documents/i);
  });

  it('applies 0% to exempt supplies', () => {
    const result = computeVat(ruleSet(), {
      ...PERIOD,
      sales: [{ net: 5_000, category: 'EXEMPT' }],
      purchases: [],
    });
    expect(result.meta?.outputVat).toBe(0);
    expect(result.totalDue).toBe(0);
  });

  it('rounds half-up at every monetary boundary', () => {
    const result = computeVat(ruleSet(), {
      ...PERIOD,
      sales: [{ net: 33.33, category: 'STANDARD' }],
      purchases: [],
    });
    expect(result.meta?.outputVat).toBe(6);
  });

  it('is deterministic for identical input', () => {
    const input = {
      ...PERIOD,
      sales: [{ net: 1_234.56, category: 'STANDARD' as const }],
      purchases: [{ net: 100.01, category: 'STANDARD' as const, vatAmount: 18, deductible: true }],
    };
    expect(computeVat(ruleSet(), input)).toEqual(computeVat(ruleSet(), input));
  });
});
