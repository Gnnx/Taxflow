import { describe, expect, it } from 'vitest';
import { computePayslip } from '../src/tax/engine/kernel';
import { ruleSet } from './helpers';

/** docs/06-TAX-ENGINE.md §6: gross €1,500 → PIT €82.00, net €1,343.00. */
describe('payroll kernel — documented worked example', () => {
  const slip = computePayslip(ruleSet(), { gross: 1_500 });

  it('takes a 5% employee pension contribution', () => {
    expect(slip.employeePension).toBe(75);
  });

  it('uses the pension-reduced taxable base', () => {
    expect(slip.taxableBase).toBe(1_425);
  });

  it('withholds €82.00 of income tax', () => {
    expect(slip.incomeTax).toBe(82);
  });

  it('pays out €1,343.00 net', () => {
    expect(slip.net).toBe(1_343);
  });

  it('adds a 5% employer contribution on top', () => {
    expect(slip.employerPension).toBe(75);
    expect(slip.employerCost).toBe(1_575);
  });

  it('breaks the tax into the 0% / 4% / 8% slices', () => {
    const slices = slip.steps.filter((s) => s.ruleCode === 'PIT_MONTHLY_BRACKETS');
    expect(slices.map((s) => s.amount).filter((amount) => amount !== 0)).toEqual([-19.2, -62.8]);
  });

  it('keeps net = gross − pension − tax', () => {
    expect(slip.gross - slip.employeePension - slip.incomeTax).toBe(slip.net);
  });

  it('cites pension and PIT rules', () => {
    expect(slip.citations.map((c) => c.code).sort()).toEqual([
      'PENSION_EMPLOYEE_RATE',
      'PENSION_EMPLOYER_RATE',
      'PIT_MONTHLY_BRACKETS',
    ]);
  });
});

describe('payroll kernel — brackets and boundaries', () => {
  const cases: [number, number, number][] = [
    // gross, expected incomeTax, expected net
    [0, 0, 0],
    [168.42, 0, 160], // taxable base lands exactly on the 0% ceiling
    [673.68, 19.2, 620.8], // taxable base at the 4% ceiling
    [2_000, 120, 1_780],
  ];

  for (const [gross, tax, net] of cases) {
    it(`gross €${gross.toFixed(2)} → tax €${tax.toFixed(2)}, net €${net.toFixed(2)}`, () => {
      const slip = computePayslip(ruleSet(), { gross });
      expect(slip.incomeTax).toBe(tax);
      expect(slip.net).toBe(net);
    });
  }

  it('never lets tax exceed the taxable base', () => {
    for (const gross of [500, 1_500, 5_000, 50_000]) {
      const slip = computePayslip(ruleSet(), { gross });
      expect(slip.incomeTax).toBeLessThan(slip.taxableBase);
    }
  });

  it('is monotonic: a higher gross never lowers tax', () => {
    let previous = -1;
    for (let gross = 0; gross <= 10_000; gross += 250) {
      const slip = computePayslip(ruleSet(), { gross });
      expect(slip.incomeTax).toBeGreaterThanOrEqual(previous);
      previous = slip.incomeTax;
    }
  });

  it('applies other deductions after tax', () => {
    const slip = computePayslip(ruleSet(), { gross: 1_500, otherDeductions: 43 });
    expect(slip.net).toBe(1_300);
  });

  it('rejects a negative gross salary', () => {
    expect(() => computePayslip(ruleSet(), { gross: -1 })).toThrow(/negative/i);
  });
});
