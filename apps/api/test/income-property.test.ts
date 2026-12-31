import { describe, expect, it } from 'vitest';
import { computeCit, computePropertyTax } from '../src/tax/engine/kernel';
import { PERIOD, ruleSet } from './helpers';

describe('CIT kernel', () => {
  const base = {
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
    revenue: 200_000,
    deductibleExpenses: 80_000,
    nonDeductibleExpenses: 5_000,
    lossCarryForward: 0,
    prepayments: 0,
    annualTurnover: 200_000,
  };

  it('applies the 10% standard rate to taxable profit', () => {
    const result = computeCit(ruleSet(), base);
    // (200,000 − 80,000 + 5,000 non-deductible) × 10%
    expect(result.meta?.taxableProfit).toBe(125_000);
    expect(result.totalDue).toBe(12_500);
  });

  it('uses the small-taxpayer rate below the turnover threshold', () => {
    const result = computeCit(ruleSet(), { ...base, annualTurnover: 40_000, revenue: 40_000, deductibleExpenses: 10_000 });
    expect(result.meta?.rate).toBe(0.03);
    // (40,000 − 10,000 + 5,000 non-deductible) × 3%
    expect(result.totalDue).toBe(1_050);
  });

  it('uses the small-taxpayer rate up to the €50,000 threshold', () => {
    const result = computeCit(ruleSet(), { ...base, annualTurnover: 50_000, revenue: 50_000, deductibleExpenses: 10_000 });
    expect(result.meta?.rate).toBe(0.03);
  });

  it('offsets carried-forward losses before applying the rate', () => {
    const result = computeCit(ruleSet(), { ...base, lossCarryForward: 100_000 });
    expect(result.meta?.taxableProfit).toBe(25_000);
    expect(result.totalDue).toBe(2_500);
  });

  it('never produces a negative liability below the loss', () => {
    const result = computeCit(ruleSet(), { ...base, revenue: 10_000, deductibleExpenses: 50_000 });
    expect(result.totalDue).toBe(0);
    expect(result.meta?.taxableProfit).toBe(0);
  });

  it('deducts prepayments from the balance due', () => {
    const result = computeCit(ruleSet(), { ...base, prepayments: 10_000 });
    expect(result.totalDue).toBe(2_500);
  });
});

describe('property tax kernel', () => {
  const rateInfo = {
    rate: 0.002,
    minRate: 0.001,
    maxRate: 0.01,
    legalReference: 'Law 06/L-016, art. 9',
    zone: 'A',
    source: 'municipal decision 2026',
  };

  const commercial = {
    periodStart: '2026-01-01',
    periodEnd: '2026-12-31',
    year: 2026,
    label: 'Business premises, Pristina',
    category: 'COMMERCIAL' as const,
    areaM2: 120,
    valuationBase: 96_000,
    ownershipShare: 1,
    isPrimaryResidence: false,
    rateInfo,
  };

  it('assesses commercial property at the municipal rate', () => {
    expect(computePropertyTax(ruleSet(), commercial).totalDue).toBe(192);
  });

  it('scales by ownership share', () => {
    expect(computePropertyTax(ruleSet(), { ...commercial, ownershipShare: 0.5 }).totalDue).toBe(96);
  });

  it('exempts the first 200 m² of a primary residence', () => {
    const result = computePropertyTax(ruleSet(), {
      ...commercial,
      category: 'RESIDENTIAL',
      isPrimaryResidence: true,
      areaM2: 150,
      valuationBase: 120_000,
    });
    expect(result.totalDue).toBe(0);
  });

  it('taxes the area above the 200 m² exemption', () => {
    const result = computePropertyTax(ruleSet(), {
      ...commercial,
      category: 'RESIDENTIAL',
      isPrimaryResidence: true,
      areaM2: 250,
      valuationBase: 200_000,
    });
    // 200,000 × 0.002 × (50 / 250)
    expect(result.totalDue).toBe(80);
  });

  it('refuses to guess when a municipality has published no rate', () => {
    expect(() => computePropertyTax(ruleSet(), { ...commercial, rateInfo: { ...rateInfo, rate: 0 } })).toThrow(
      /no municipal rate/i,
    );
  });

  it('warns when a rate sits outside the statutory band', () => {
    const result = computePropertyTax(ruleSet(), { ...commercial, rateInfo: { ...rateInfo, rate: 0.05 } });
    expect(result.warnings.join(' ')).toMatch(/outside the statutory band/i);
  });
});
