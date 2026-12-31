import { round2 } from '../../common/money';
import { AppError } from '../../common/errors';
import { RuleSet, applyBrackets, dueDateFor, isoDate } from './ruleset';
import { TaxResult, TaxStep, VatInput } from './types';

/**
 * The tax kernel: pure functions of (rules, inputs). No I/O, no clock, no
 * randomness. Every monetary boundary is rounded half-up to 2 dp and the
 * rounding is reflected in the emitted steps.
 */

function baseResult(rs: RuleSet, taxType: TaxResult['taxType'], periodStart: string, periodEnd: string): Pick<
  TaxResult,
  'taxType' | 'periodStart' | 'periodEnd' | 'rulePackId' | 'rulePackVersion' | 'rulePackHash'
> {
  return {
    taxType,
    periodStart,
    periodEnd,
    rulePackId: rs.pack.id,
    rulePackVersion: rs.pack.version,
    rulePackHash: rs.pack.hash,
  };
}

function finish(
  rs: RuleSet,
  partial: Omit<TaxResult, 'usesUnverifiedRules' | 'citations'>,
  usedRuleCodes: string[],
): TaxResult {
  const citations = rs.citations(usedRuleCodes);
  const usesUnverifiedRules = citations.some((c) => c.verification !== 'LEGALLY_VERIFIED');
  return { ...partial, citations, usesUnverifiedRules };
}

/* --------------------------------------------------------------------- VAT -- */

export function computeVat(rs: RuleSet, input: VatInput): TaxResult {
  const steps: TaxStep[] = [];
  const lines: TaxResult['lines'] = [];
  const warnings: string[] = [];
  const used = ['VAT_FILING_DEADLINE'];

  const byCategory = new Map<string, number>();
  for (const sale of input.sales) {
    byCategory.set(sale.category, round2((byCategory.get(sale.category) ?? 0) + sale.net));
  }

  let outputVat = 0;
  let index = 0;
  for (const [category, net] of [...byCategory.entries()].sort()) {
    if (category === 'STANDARD') used.push('VAT_STANDARD_RATE');
    if (category === 'REDUCED') used.push('VAT_REDUCED_RATE');
    const rate = rs.vatRateForCategory(category);
    const vat = round2(net * rate);
    outputVat = round2(outputVat + vat);
    lines.push({
      code: `OUTPUT_${category}`,
      label: `Output VAT — ${category.toLowerCase()} rate ${(rate * 100).toFixed(0)}%`,
      amount: vat,
      ruleCode: category === 'REDUCED' ? 'VAT_REDUCED_RATE' : 'VAT_STANDARD_RATE',
    });
    steps.push({
      index: ++index,
      label: `Output VAT on ${category.toLowerCase()} supplies`,
      detail: `Taxable base €${net.toFixed(2)} at ${(rate * 100).toFixed(0)}%`,
      expression: `${net.toFixed(2)} × ${(rate * 100).toFixed(0)}% = €${vat.toFixed(2)}`,
      amount: vat,
      ruleCode: category === 'REDUCED' ? 'VAT_REDUCED_RATE' : 'VAT_STANDARD_RATE',
      legalReference: rs.rule(category === 'REDUCED' ? 'VAT_REDUCED_RATE' : 'VAT_STANDARD_RATE').legalReference,
    });
  }

  let deductibleBase = 0;
  let inputVat = 0;
  let blockedBase = 0;
  let blockedVat = 0;

  for (const purchase of input.purchases) {
    const rate = rs.vatRateForCategory(purchase.category);
    const vat = round2(purchase.net * rate);
    if (purchase.blocked || purchase.deductible === false) {
      blockedBase = round2(blockedBase + purchase.net);
      blockedVat = round2(blockedVat + vat);
      warnings.push(
        `${purchase.description ?? 'A purchase'} of €${purchase.net.toFixed(2)} is not deductible and was excluded from input VAT.`,
      );
    } else {
      deductibleBase = round2(deductibleBase + purchase.net);
      inputVat = round2(inputVat + vat);
      if (purchase.category === 'STANDARD') used.push('VAT_STANDARD_RATE');
      if (purchase.category === 'REDUCED') used.push('VAT_REDUCED_RATE');
    }
  }

  if (deductibleBase > 0 || inputVat > 0) {
    lines.push({ code: 'INPUT_VAT', label: 'Deductible input VAT', amount: -inputVat });
    steps.push({
      index: ++index,
      label: 'Deductible input VAT',
      detail: `Deductible purchases of €${deductibleBase.toFixed(2)}`,
      expression: `${deductibleBase.toFixed(2)} at applicable rates = €${inputVat.toFixed(2)} credited`,
      amount: -inputVat,
      ruleCode: 'VAT_INPUT_DEDUCTIBLE',
      legalReference: rs.has('VAT_INPUT_DEDUCTIBLE')
        ? rs.rule('VAT_INPUT_DEDUCTIBLE').legalReference
        : rs.rule('VAT_STANDARD_RATE').legalReference,
    });
    if (rs.has('VAT_INPUT_DEDUCTIBLE')) used.push('VAT_INPUT_DEDUCTIBLE');
  }

  if (blockedVat > 0) {
    steps.push({
      index: ++index,
      label: 'Blocked input VAT',
      detail: `€${blockedBase.toFixed(2)} of purchases are non-deductible and give no credit`,
      amount: 0,
      ruleCode: 'VAT_NON_DEDUCTIBLE_REPRESENTATION',
      legalReference: rs.has('VAT_NON_DEDUCTIBLE_REPRESENTATION')
        ? rs.rule('VAT_NON_DEDUCTIBLE_REPRESENTATION').legalReference
        : undefined,
    });
    if (rs.has('VAT_NON_DEDUCTIBLE_REPRESENTATION')) used.push('VAT_NON_DEDUCTIBLE_REPRESENTATION');
  }

  const netPosition = round2(outputVat - inputVat);
  const payable = netPosition > 0 ? netPosition : 0;
  const credit = netPosition < 0 ? Math.abs(netPosition) : 0;

  steps.push({
    index: ++index,
    label: credit > 0 ? 'VAT credit carried forward' : 'VAT payable',
    detail:
      credit > 0
        ? 'Input VAT exceeds output VAT; the excess is carried forward to the next period'
        : 'Output VAT less deductible input VAT',
    expression: `€${outputVat.toFixed(2)} − €${inputVat.toFixed(2)} = €${netPosition.toFixed(2)}`,
    amount: payable,
    ruleCode: 'VAT_FILING_DEADLINE',
    legalReference: rs.rule('VAT_FILING_DEADLINE').legalReference,
  });

  if (credit > 0) {
    warnings.push(
      'The period ends in a VAT credit. Credits are carried forward; only a legally compliant refund claim can be paid out.',
    );
  }
  if (input.purchases.length === 0) {
    warnings.push('No purchase documents were found for this period. Confirm that all supplier invoices were uploaded.');
  }

  const dueDate = isoDate(dueDateFor(rs.deadline('VAT_FILING_DEADLINE'), input.periodEnd));

  return finish(
    rs,
    {
      ...baseResult(rs, 'VAT', input.periodStart, input.periodEnd),
      totalDue: payable,
      dueDate,
      lines,
      steps,
      warnings,
      meta: {
        outputVat,
        inputVat,
        blockedVat,
        creditCarriedForward: credit,
        deductibleBase,
        blockedBase,
        netPosition,
      },
    },
    used,
  );
}

/* --------------------------------------------------------------------- CIT -- */

export interface CitInput {
  periodStart: string;
  periodEnd: string;
  revenue: number;
  deductibleExpenses: number;
  nonDeductibleExpenses: number;
  lossCarryForward: number;
  prepayments: number;
  annualTurnover: number;
}

export function computeCit(rs: RuleSet, input: CitInput): TaxResult {
  const steps: TaxStep[] = [];
  const lines: TaxResult['lines'] = [];
  const warnings: string[] = [];
  const used = ['CIT_STANDARD_RATE', 'CIT_ANNUAL_DEADLINE'];

  let index = 0;
  const accountingProfit = round2(input.revenue - input.deductibleExpenses);
  steps.push({
    index: ++index,
    label: 'Accounting profit',
    detail: 'Revenue less deductible expenses for the fiscal year',
    expression: `€${input.revenue.toFixed(2)} − €${input.deductibleExpenses.toFixed(2)} = €${accountingProfit.toFixed(2)}`,
    amount: accountingProfit,
  });

  const lossYears = rs.has('CIT_LOSS_CARRYFORWARD_YEARS') ? rs.number('CIT_LOSS_CARRYFORWARD_YEARS') : 0;
  const lossUsed = round2(Math.max(0, Math.min(input.lossCarryForward, Math.max(0, accountingProfit + input.nonDeductibleExpenses))));
  if (lossUsed > 0) {
    used.push('CIT_LOSS_CARRYFORWARD_YEARS');
    steps.push({
      index: ++index,
      label: 'Loss carried forward applied',
      detail: `Losses may be offset for up to ${lossYears} years`,
      expression: `− €${lossUsed.toFixed(2)}`,
      amount: -lossUsed,
      ruleCode: 'CIT_LOSS_CARRYFORWARD_YEARS',
      legalReference: rs.has('CIT_LOSS_CARRYFORWARD_YEARS')
        ? rs.rule('CIT_LOSS_CARRYFORWARD_YEARS').legalReference
        : undefined,
    });
  }

  if (input.nonDeductibleExpenses > 0) {
    steps.push({
      index: ++index,
      label: 'Non-deductible expenses added back',
      detail: 'Expenses disallowed for tax purposes increase taxable profit',
      expression: `+ €${input.nonDeductibleExpenses.toFixed(2)}`,
      amount: input.nonDeductibleExpenses,
    });
  }

  const taxableProfit = round2(Math.max(0, accountingProfit + input.nonDeductibleExpenses - lossUsed));

  let rateCode = 'CIT_STANDARD_RATE';
  let rate = rs.rate('CIT_STANDARD_RATE');
  if (rs.has('CIT_SMALL_TAXPAYER_THRESHOLD') && rs.has('CIT_SMALL_TAXPAYER_RATE')) {
    const threshold = rs.number('CIT_SMALL_TAXPAYER_THRESHOLD');
    if (input.annualTurnover > 0 && input.annualTurnover <= threshold) {
      rateCode = 'CIT_SMALL_TAXPAYER_RATE';
      rate = rs.rate('CIT_SMALL_TAXPAYER_RATE');
      warnings.push(
        `The small-taxpayer rate was applied because annual turnover of €${input.annualTurnover.toFixed(2)} is within the €${threshold.toFixed(0)} threshold. Confirm eligibility under the applicable article.`,
      );
    }
  }
  used.push(rateCode);

  const grossTax = round2(taxableProfit * rate);
  steps.push({
    index: ++index,
    label: `Corporate income tax at ${(rate * 100).toFixed(1)}%`,
    detail: `Taxable profit €${taxableProfit.toFixed(2)}`,
    expression: `${taxableProfit.toFixed(2)} × ${(rate * 100).toFixed(1)}% = €${grossTax.toFixed(2)}`,
    amount: grossTax,
    ruleCode: rateCode,
    legalReference: rs.rule(rateCode).legalReference,
  });

  lines.push({ code: 'CIT_GROSS', label: 'Corporate income tax', amount: grossTax, ruleCode: rateCode });

  if (input.prepayments > 0) {
    lines.push({ code: 'CIT_PREPAYMENTS', label: 'Prepayments credited', amount: -input.prepayments });
    steps.push({
      index: ++index,
      label: 'Prepayments credited',
      detail: 'Amounts already paid during the year',
      expression: `− €${input.prepayments.toFixed(2)}`,
      amount: -input.prepayments,
    });
  }

  const payable = round2(Math.max(0, grossTax - input.prepayments));
  if (grossTax - input.prepayments < 0) {
    warnings.push('Prepayments exceed the calculated liability; the excess is creditable against future periods.');
  }

  const dueDate = isoDate(dueDateFor(rs.deadline('CIT_ANNUAL_DEADLINE'), input.periodEnd));

  return finish(
    rs,
    {
      ...baseResult(rs, 'CIT', input.periodStart, input.periodEnd),
      totalDue: payable,
      dueDate,
      lines,
      steps,
      warnings,
      meta: { accountingProfit, taxableProfit, rate, grossTax, prepayments: input.prepayments, lossUsed },
    },
    used,
  );
}

/* --------------------------------------------------------------------- PIT -- */

export interface PitIncome {
  category: string;
  gross: number;
  withheld: number;
  contributions: number;
}

export interface PitInput {
  year: number;
  periodStart: string;
  periodEnd: string;
  incomes: PitIncome[];
  deductions: number;
  /** Set for the annual reconciliation; monthly computations use the monthly table. */
  monthly?: boolean;
}

export function computePit(rs: RuleSet, input: PitInput): TaxResult {
  const steps: TaxStep[] = [];
  const lines: TaxResult['lines'] = [];
  const warnings: string[] = [];
  const bracketCode = input.monthly ? 'PIT_MONTHLY_BRACKETS' : 'PIT_ANNUAL_BRACKETS';
  const used = [bracketCode, input.monthly ? 'PAYROLL_FILING_DEADLINE' : 'PIT_ANNUAL_DEADLINE'];

  const totalGross = round2(input.incomes.reduce((a, i) => a + i.gross, 0));
  const totalWithheld = round2(input.incomes.reduce((a, i) => a + i.withheld, 0));
  const totalContributions = round2(input.incomes.reduce((a, i) => a + i.contributions, 0));

  let index = 0;
  for (const income of input.incomes) {
    lines.push({
      code: `INCOME_${income.category}`,
      label: `${income.category.replace(/_/g, ' ').toLowerCase()} income`,
      amount: income.gross,
    });
  }

  steps.push({
    index: ++index,
    label: 'Total gross income',
    detail: `${input.incomes.length} income source${input.incomes.length === 1 ? '' : 's'} declared for the year`,
    expression: `€${totalGross.toFixed(2)}`,
    amount: totalGross,
  });

  let deductionAllowed = input.deductions;
  if (rs.has('PIT_DEDUCTION_CAP')) {
    const cap = rs.number('PIT_DEDUCTION_CAP');
    if (deductionAllowed > cap) {
      warnings.push(
        `Deductions were capped at €${cap.toFixed(2)} per the deduction cap rule (claimed €${input.deductions.toFixed(2)}).`,
      );
      deductionAllowed = cap;
    }
    used.push('PIT_DEDUCTION_CAP');
  }

  const taxableIncome = round2(Math.max(0, totalGross - totalContributions - deductionAllowed));
  if (deductionAllowed > 0) {
    steps.push({
      index: ++index,
      label: 'Deductions and contributions',
      detail: 'Statutory contributions and eligible deductions reduce taxable income',
      expression: `− €${round2(deductionAllowed + totalContributions).toFixed(2)}`,
      amount: -round2(deductionAllowed + totalContributions),
    });
  }

  const { tax, slices } = applyBrackets(taxableIncome, rs.brackets(bracketCode));
  const brackets = rs.brackets(bracketCode);
  for (const slice of slices) {
    if (slice.taxable <= 0) continue;
    steps.push({
      index: ++index,
      label: `Bracket ${(slice.rate * 100).toFixed(0)}%`,
      detail: `Taxable slice €${slice.taxable.toFixed(2)}`,
      expression: `${slice.taxable.toFixed(2)} × ${(slice.rate * 100).toFixed(0)}% = €${slice.tax.toFixed(2)}`,
      amount: slice.tax,
      ruleCode: bracketCode,
      legalReference: rs.rule(bracketCode).legalReference,
    });
  }
  lines.push({ code: 'PIT_CALCULATED', label: 'Personal income tax', amount: tax, ruleCode: bracketCode });

  if (totalWithheld > 0) {
    lines.push({ code: 'PIT_WITHHELD', label: 'Tax already withheld', amount: -totalWithheld });
    steps.push({
      index: ++index,
      label: 'Withholding credited',
      detail: 'Tax withheld at source by employers or payers',
      expression: `− €${totalWithheld.toFixed(2)}`,
      amount: -totalWithheld,
    });
  }

  const balance = round2(tax - totalWithheld);
  const payable = balance > 0 ? balance : 0;
  const refund = balance < 0 ? Math.abs(balance) : 0;
  if (refund > 0) {
    warnings.push(`Withholding exceeds the calculated liability; €${refund.toFixed(2)} is a potential refund.`);
  }
  if (rs.brackets(bracketCode).some((b) => b.rate === 0) === false) {
    warnings.push('The applied bracket table has no zero-rate band; confirm the rule pack version.');
  }

  const dueDate = isoDate(dueDateFor(rs.deadline(input.monthly ? 'PAYROLL_FILING_DEADLINE' : 'PIT_ANNUAL_DEADLINE'), input.periodEnd));

  return finish(
    rs,
    {
      ...baseResult(rs, 'PIT', input.periodStart, input.periodEnd),
      totalDue: payable,
      dueDate,
      lines,
      steps,
      warnings,
      meta: { totalGross, totalWithheld, totalContributions, taxableIncome, tax, refund, bracketCount: brackets.length },
    },
    used,
  );
}

/* ----------------------------------------------------------------- payroll -- */

export interface PayslipComputation {
  gross: number;
  employeePension: number;
  taxableBase: number;
  incomeTax: number;
  net: number;
  employerPension: number;
  employerCost: number;
  steps: TaxStep[];
  citations: { code: string; legalReference: string; verification: string }[];
}

export function computePayslip(rs: RuleSet, input: { gross: number; otherDeductions?: number }): PayslipComputation {
  const steps: TaxStep[] = [];
  let index = 0;
  const gross = round2(input.gross);
  if (gross < 0) throw AppError.unprocessable('NEGATIVE_GROSS', 'Gross salary cannot be negative');

  const employeeRate = rs.rate('PENSION_EMPLOYEE_RATE');
  const employerRate = rs.rate('PENSION_EMPLOYER_RATE');
  const employeePension = round2(gross * employeeRate);
  const taxableBase = round2(gross - employeePension);

  steps.push({
    index: ++index,
    label: 'Gross salary',
    detail: 'Contractual gross for the month',
    expression: `€${gross.toFixed(2)}`,
    amount: gross,
  });
  steps.push({
    index: ++index,
    label: `Employee pension contribution ${(employeeRate * 100).toFixed(0)}%`,
    detail: 'Mandatory employee social contribution',
    expression: `${gross.toFixed(2)} × ${(employeeRate * 100).toFixed(0)}% = €${employeePension.toFixed(2)}`,
    amount: -employeePension,
    ruleCode: 'PENSION_EMPLOYEE_RATE',
    legalReference: rs.rule('PENSION_EMPLOYEE_RATE').legalReference,
  });

  const { tax, slices } = applyBrackets(taxableBase, rs.brackets('PIT_MONTHLY_BRACKETS'));
  for (const slice of slices) {
    if (slice.taxable <= 0) continue;
    steps.push({
      index: ++index,
      label: `Income tax ${(slice.rate * 100).toFixed(0)}%`,
      detail: `Taxable slice €${slice.taxable.toFixed(2)}`,
      expression: `${slice.taxable.toFixed(2)} × ${(slice.rate * 100).toFixed(0)}% = €${slice.tax.toFixed(2)}`,
      amount: -slice.tax,
      ruleCode: 'PIT_MONTHLY_BRACKETS',
      legalReference: rs.rule('PIT_MONTHLY_BRACKETS').legalReference,
    });
  }

  const other = round2(input.otherDeductions ?? 0);
  const net = round2(gross - employeePension - tax - other);
  const employerPension = round2(gross * employerRate);

  steps.push({
    index: ++index,
    label: 'Net salary',
    detail: 'Gross less employee contribution and income tax',
    expression: `${gross.toFixed(2)} − ${employeePension.toFixed(2)} − ${tax.toFixed(2)}${other ? ` − ${other.toFixed(2)}` : ''} = €${net.toFixed(2)}`,
    amount: net,
  });
  steps.push({
    index: ++index,
    label: `Employer pension contribution ${(employerRate * 100).toFixed(0)}%`,
    detail: 'Paid by the employer in addition to gross salary',
    expression: `${gross.toFixed(2)} × ${(employerRate * 100).toFixed(0)}% = €${employerPension.toFixed(2)}`,
    amount: employerPension,
    ruleCode: 'PENSION_EMPLOYER_RATE',
    legalReference: rs.rule('PENSION_EMPLOYER_RATE').legalReference,
  });

  return {
    gross,
    employeePension,
    taxableBase,
    incomeTax: tax,
    net,
    employerPension,
    employerCost: round2(gross + employerPension),
    steps,
    citations: rs.citations(['PENSION_EMPLOYEE_RATE', 'PENSION_EMPLOYER_RATE', 'PIT_MONTHLY_BRACKETS']),
  };
}

/* ---------------------------------------------------------------- property -- */

export interface PropertyRateInfo {
  rate: number;
  minRate: number;
  maxRate: number;
  legalReference: string;
  zone: string;
  source: string;
}

export interface PropertyInput {
  periodStart: string;
  periodEnd: string;
  year: number;
  label: string;
  category: 'RESIDENTIAL' | 'COMMERCIAL' | 'AGRICULTURAL' | 'CONSTRUCTION_LAND' | 'OTHER';
  areaM2: number;
  valuationBase: number;
  ownershipShare: number;
  isPrimaryResidence: boolean;
  rateInfo: PropertyRateInfo;
}

export function computePropertyTax(rs: RuleSet, input: PropertyInput): TaxResult {
  const steps: TaxStep[] = [];
  const lines: TaxResult['lines'] = [];
  const warnings: string[] = [];
  const used: string[] = [];

  if (!Number.isFinite(input.rateInfo.rate) || input.rateInfo.rate <= 0) {
    throw AppError.unprocessable('PROPERTY_RATE_MISSING', 'No municipal rate is published for this category and year');
  }
  if (input.rateInfo.rate < input.rateInfo.minRate || input.rateInfo.rate > input.rateInfo.maxRate) {
    warnings.push(
      `The municipal rate of ${(input.rateInfo.rate * 100).toFixed(3)}% is outside the statutory band ` +
        `${(input.rateInfo.minRate * 100).toFixed(3)}%–${(input.rateInfo.maxRate * 100).toFixed(3)}%. Review the municipality's decision.`,
    );
  }

  let index = 0;
  const grossValue = round2(input.valuationBase * input.ownershipShare);
  steps.push({
    index: ++index,
    label: 'Taxable value',
    detail: `Valuation base €${input.valuationBase.toFixed(2)} × ownership share ${(input.ownershipShare * 100).toFixed(2)}%`,
    expression: `${input.valuationBase.toFixed(2)} × ${input.ownershipShare} = €${grossValue.toFixed(2)}`,
    amount: grossValue,
  });

  let exemptArea = 0;
  if (input.isPrimaryResidence && rs.has('PROPERTY_PRIMARY_RESIDENCE_EXEMPTION')) {
    const exemption = rs.rule('PROPERTY_PRIMARY_RESIDENCE_EXEMPTION').params as {
      exemptAreaM2?: number;
      appliesTo?: string;
    };
    const cap = exemption.exemptAreaM2 ?? 0;
    exemptArea = Math.min(input.areaM2, cap);
    used.push('PROPERTY_PRIMARY_RESIDENCE_EXEMPTION');
    steps.push({
      index: ++index,
      label: 'Primary residence exemption',
      detail: `First ${cap} m² of the primary residence are exempt`,
      expression: `${exemptArea.toFixed(2)} m² exempt of ${input.areaM2.toFixed(2)} m²`,
      amount: 0,
      ruleCode: 'PROPERTY_PRIMARY_RESIDENCE_EXEMPTION',
      legalReference: rs.rule('PROPERTY_PRIMARY_RESIDENCE_EXEMPTION').legalReference,
    });
  }

  const ratio = input.areaM2 > 0 ? (input.areaM2 - exemptArea) / input.areaM2 : 1;
  const assessed = round2(grossValue * input.rateInfo.rate * ratio);

  steps.push({
    index: ++index,
    label: `Municipal rate ${(input.rateInfo.rate * 100).toFixed(3)}%`,
    detail: `${input.category.replace(/_/g, ' ').toLowerCase()}, zone ${input.rateInfo.zone} (${input.rateInfo.source})`,
    expression: `${grossValue.toFixed(2)} × ${(input.rateInfo.rate * 100).toFixed(3)}%${ratio < 1 ? ` × ${(ratio * 100).toFixed(2)}% taxable area` : ''} = €${assessed.toFixed(2)}`,
    amount: assessed,
    legalReference: input.rateInfo.legalReference,
  });

  lines.push({ code: 'PROPERTY_TAX', label: 'Property tax assessed', amount: assessed });

  if (rs.has('PROPERTY_BILL_DEADLINE')) used.push('PROPERTY_BILL_DEADLINE');
  const dueDate = rs.has('PROPERTY_BILL_DEADLINE')
    ? isoDate(dueDateFor(rs.deadline('PROPERTY_BILL_DEADLINE'), input.periodEnd))
    : null;

  return finish(
    rs,
    {
      ...baseResult(rs, 'PROPERTY', input.periodStart, input.periodEnd),
      totalDue: assessed,
      dueDate,
      lines,
      steps,
      warnings,
      meta: {
        assessed,
        rate: input.rateInfo.rate,
        grossValue,
        exemptArea,
        taxableRatio: ratio,
        municipalityRule: input.rateInfo.legalReference,
      },
    },
    used,
  );
}
