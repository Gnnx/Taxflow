export interface Principal {
  user: { id: string; email: string; fullName: string; locale: 'sq' | 'en' };
  tenant: { id: string; type: string; name: string; role: string } | null;
  institutionId: string | null;
  permissions: string[];
  /** The password in use was issued by someone else and must be replaced. */
  mustChangePassword?: boolean;
}

export interface Position {
  year: number;
  month: number;
  monthStart: string;
  monthEnd: string;
  revenueYtd: number;
  expensesYtd: number;
  vatOutputYtd: number;
  vatInputYtd: number;
  vatPositionYtd: number;
  latestVat: { id: string; amount: number; periodEnd: string; dueDate: string } | null;
  latestCit: { id: string; amount: number; dueDate: string } | null;
  obligations: { outstanding: number; overdue: number; settled: number; count: number };
  nextObligation: { id: string; taxType: string; amount: number; dueDate: string } | null;
  openRiskSignals: number;
}

export interface Dashboard {
  position: Position;
  documents: { needsReview: number; approved: number; total: number };
  risk: { band: string; score: number; openSignals: number; bySeverity: Record<string, number> };
  property: { assessed: number; outstanding: number };
  payroll: { month: boolean; net?: number; status?: string } | null;
  deadlines: Deadline[];
  notifications: Notification[];
}

export interface Deadline {
  id: string;
  tax_type: string;
  amount: string;
  paid_amount: string;
  due_date: string;
  status: string;
  authority: string;
  days_remaining: number;
}

export interface DocumentSummary {
  id: string;
  filename: string;
  kind: string;
  status: string;
  sizeBytes: number;
  uploadedAt: string;
  approvedAt: string | null;
  confidence: number | null;
  supplier: string | null;
  invoiceNumber: string | null;
  issueDate: string | null;
  total: number | null;
  vatAmount: number | null;
  currency: string;
  category: string | null;
}

export interface ExtractionDetail {
  id?: string;
  confidence: number;
  fields: Record<string, unknown>;
  evidence: { field: string; text: string; page: number; confidence: number }[];
  validations: { code: string; severity: string; message: string }[];
  warnings: string[];
  provider?: string;
  model?: string;
}

export interface DocumentDetail extends DocumentSummary {
  extraction: ExtractionDetail | null;
  rawText?: string | null;
  fileUrl?: string | null;
}

export interface Computation {
  id: string;
  tax_type: string;
  period_start: string;
  period_end: string;
  total_due: string;
  rule_pack_id: string;
  status: string;
  created_at: string;
}

export interface ComputationDetail extends Computation {
  result: {
    totalDue: number;
    dueDate: string;
    rulePackVersion: string;
    rulePackHash: string;
    usesUnverifiedRules: boolean;
    lines: { code: string; label: string; amount: number; ruleCode?: string }[];
    steps: { index: number; label: string; detail?: string; expression?: string; amount: number; ruleCode?: string; legalReference?: string }[];
    warnings: string[];
    citations: { code: string; legalReference: string; description: string; verification: string }[];
    meta?: Record<string, number>;
  } | null;
}

export interface Declaration {
  id: string;
  tax_type: string;
  period_start: string;
  period_end: string;
  status: string;
  total_declared: number;
  reference: string | null;
  submitted_at: string | null;
  prepared_by_name?: string | null;
  approved_by_name?: string | null;
}

export interface Obligation {
  id: string;
  tax_type: string;
  authority: string;
  period_start: string;
  period_end: string;
  amount: number;
  paid_amount: number;
  due_date: string;
  status: string;
  reference: string | null;
  balance: number;
}

export interface Payment {
  id: string;
  paid_on: string;
  amount: number;
  method: string;
  provider: string;
  reference: string | null;
  status: string;
}

export interface RiskSignal {
  id: string;
  code: string;
  category: string;
  severity: string;
  score: number;
  title: string;
  explanation: string;
  evidence: Record<string, unknown>;
  detected_at: string;
  status: string;
}

export interface Notification {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export interface Employee {
  id: string;
  full_name: string;
  position: string | null;
  department: string | null;
  start_date: string;
  status: string;
  gross_salary: number;
  allowances: number;
  contract_type: string;
  personal_id_last4: string | null;
  bank_account_masked: string | null;
}

export interface PayrollRun {
  id: string;
  year: number;
  month: number;
  status: string;
  totals: {
    gross: number;
    net: number;
    incomeTax: number;
    employeePension: number;
    employerPension: number;
    payrollDue: number;
    employees: number;
    rulePack: string;
    usesUnverifiedRules: boolean;
  };
  created_at: string;
  posted_at: string | null;
}

export interface Property {
  id: string;
  label: string;
  address: string | null;
  category: string;
  zone: string | null;
  area_m2: number;
  valuation_base: number;
  valuation_year: number;
  ownership_share: number;
  is_primary_residence: boolean;
  status: string;
  municipality_name_sq: string | null;
  municipality_name_en: string | null;
}

export interface PropertyBill {
  id: string;
  property_id: string;
  year: number;
  installment: number;
  assessed_amount: number;
  computed_amount: number;
  variance: number;
  due_date: string;
  status: string;
  paid_amount: number;
  property_label: string;
  municipality_name_sq: string | null;
  municipality_name_en: string | null;
}

export interface AssistantAnswer {
  conversationId?: string;
  answer: string;
  citations: { code?: string; legalReference?: string; description?: string; verification?: string }[];
  toolTrace: { tool: string; args?: unknown; resultSummary?: string }[];
  groundingOk: boolean;
  confidence: number;
  model: string;
  provider: string;
  intent?: string;
}

export interface AuditEntry {
  id: string;
  actor_email: string | null;
  actor_kind: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  outcome: string;
  created_at: string;
}

export interface List<T> {
  items: T[];
  nextCursor?: string | null;
}
