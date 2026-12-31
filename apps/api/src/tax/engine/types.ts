export type TaxType = 'VAT' | 'CIT' | 'PIT' | 'PAYROLL' | 'PROPERTY';

export type RuleKind =
  | 'RATE'
  | 'BRACKET'
  | 'THRESHOLD'
  | 'DEDUCTION_CAP'
  | 'CONTRIBUTION'
  | 'DEADLINE'
  | 'EXEMPTION'
  | 'NON_DEDUCTIBLE'
  | 'INTEREST';

export type Verification = 'DRAFT_UNVERIFIED' | 'PENDING_REVIEW' | 'LEGALLY_VERIFIED';

export interface TaxRule {
  code: string;
  taxType: TaxType | 'GENERAL';
  kind: RuleKind;
  params: Record<string, unknown>;
  legalReference: string;
  description: string;
  verification: Verification;
}

export interface RulePack {
  id: string;
  jurisdiction: string;
  version: string;
  title: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'RETIRED';
  verification: Verification;
  hash: string;
  rules: TaxRule[];
}

export interface Bracket {
  /** Upper bound of the slice; null means "no upper bound". */
  upTo: number | null;
  rate: number;
}

export interface DeadlineRule {
  frequency: 'MONTHLY' | 'ANNUAL' | 'INSTALLMENTS';
  /** Monthly: day of the following month. */
  dayOfFollowingMonth?: number;
  /** Annual: month/day in the following year. */
  month?: number;
  day?: number;
  /** Installments: calendar dates within the fiscal year. */
  dates?: { month: number; day: number; label?: string }[];
}

export interface TaxStep {
  index: number;
  label: string;
  detail: string;
  ruleCode?: string;
  legalReference?: string;
  amount?: number;
  /** Formula shown to the user, e.g. "(1,425.00 − 640.00) × 8% = €62.80" */
  expression?: string;
}

export interface TaxLine {
  code: string;
  label: string;
  amount: number;
  ruleCode?: string;
}

export interface RuleCitation {
  code: string;
  legalReference: string;
  description: string;
  verification: Verification;
}

export interface TaxResult {
  taxType: TaxType;
  periodStart: string;
  periodEnd: string;
  rulePackId: string;
  rulePackVersion: string;
  rulePackHash: string;
  totalDue: number;
  dueDate: string | null;
  lines: TaxLine[];
  steps: TaxStep[];
  citations: RuleCitation[];
  warnings: string[];
  /** Extra structured output (e.g. per-employee payroll results, VAT credit). */
  meta: Record<string, unknown>;
  /** True when any figure depends on a rule that is not legally verified. */
  usesUnverifiedRules: boolean;
}

export interface VatLineInput {
  net: number;
  category: 'STANDARD' | 'REDUCED' | 'ZERO' | 'EXEMPT';
  deductible?: boolean;
  blocked?: boolean;
  description?: string;
}

export interface VatInput {
  periodStart: string;
  periodEnd: string;
  sales: VatLineInput[];
  purchases: VatLineInput[];
}
