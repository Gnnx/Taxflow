# 02 — Functional Modules

Each module below states its purpose, the entities it owns, its workflows and state machines, its API surface, and where AI participates. The rule everywhere: **AI proposes, the deterministic engine decides, a human approves.**

---

## A. Business Tax Automation

**Purpose.** Turn a business's raw documents into an accurate, explainable tax position and the declarations that follow from it.

**Entities.** `tenant`, `business_profile`, `fiscal_period`, `ledger_entry`, `vat_line`, `tax_computation`, `declaration`, `obligation`.

**Workflows**

1. *Document → ledger.* Approved invoices produce `ledger_entry` rows (revenue/expense, net, VAT, account code, counterparty, period).
2. *VAT position.* For a period: output VAT on sales − deductible input VAT on purchases (only where the supplier is VAT-registered and the invoice is valid), carried forward credit if negative.
3. *Corporate income tax.* Accounting profit ± non-deductible adjustments ± loss carry-forward (capped by rule pack) × applicable rate; prepayments credited.
4. *Declaration assembly.* Period + rule pack → `declaration` in `DRAFT`; totals must reconcile with the ledger; mismatches block submission.
5. *Obligation and deadline.* Declarations and payroll generate dated `obligation` rows; the compliance engine schedules reminders.

**State machine — declaration.** `DRAFT → IN_REVIEW → APPROVED → SUBMITTED → ACCEPTED | REJECTED`, with `AMENDED` as a terminal variant of `ACCEPTED`. Only `APPROVED`/`AMENDED` may be submitted; every transition is audited with actor and timestamp.

**Detections.** Missing supplier invoices referenced by a purchase order, duplicate invoice numbers, VAT rate inconsistent with the counterparty's registration status, revenue drop against the trailing 3-month median.

**AI.** Invoice Agent extracts and categorises; Audit Agent raises inconsistencies; Assistant Agent explains changes in liability; Reporting Agent drafts monthly/quarterly/annual packs. No AI output writes to `ledger_entry` without human approval.

**Kosovo notes.** VAT registration threshold and standard/reduced rates are rule-pack values. Deductibility of input VAT requires a compliant invoice — the engine encodes the validity predicates, not the model.

---

## B. Personal Tax Automation

**Purpose.** Give citizens a single, understandable view of income, deductions and obligations across employment, self-employment, rent, and other sources.

**Entities.** `personal_profile`, `income_source`, `deduction_claim`, `tax_computation`, `declaration`, `obligation`.

**Workflow.** Employment income arrives by manual entry, payslip upload, or employer payroll (Module D). Self-employment income is derived from business ledgers when the same user owns both. Deductions are claimed with evidence, validated against rule-pack caps, then aggregated per income class. Progressive brackets are applied per the pack's annual schedule, with employment withholding credited and final liability (or refund) computed.

**Transparency.** Every computation renders as a step list: bracket slice → rate → tax, deduction cap applied, credits, final amount. The user can open each step and read the legal reference.

**AI.** Assistant Agent answers "why is my tax higher this year?" by diffing two computations and attributing the delta to bracket crossings, income changes, and expiring deductions.

---

## C. Property Tax Management

**Purpose.** Municipal property tax made legible: correct valuation basis, correct rate, correct bill, correct deadline.

**Entities.** `property`, `property_valuation`, `municipality_rate_table`, `property_tax_bill`, `bill_line`, `payment`.

> **Scope boundary.** This module deliberately contains **no cadastral functionality** — no parcel registration, no cadastral maps, no land surveying, no ownership-register integration, no cadastral data analysis. It consumes the *legally established valuation information* supplied by an authorised source (or entered by the taxpayer from an official document) and works forward from there.

**Workflow**

1. Property is registered with classification (residential / commercial / agricultural / construction land) and the official valuation base.
2. The engine resolves the municipality's **rate table** — which is municipal data within legally bounded bands — by category, zone and year.
3. Bill is computed: `valuation × rate`, plus any legally defined surcharge, minus exemptions the taxpayer qualifies for.
4. Bill becomes obligations with installment due dates; uploads of official bills are parsed and **cross-checked against the engine's own computation** — a mismatch raises a *possible calculation inconsistency*, never an accusation.
5. Payments are matched; outstanding balance and history are derived, not stored as truth.

**Detections.** Bill amount differing from recomputed amount, duplicate bill for the same property/period, payment without a matching bill, bill for a property the user has flagged as sold, installment overdue beyond the grace period.

**AI.** Invoice Agent reads scanned municipal bills; Property Tax Agent explains the derivation and flags deltas; Assistant Agent answers "how much do I owe the municipality and when?".

---

## D. Payroll and Social Contributions

**Purpose.** Monthly payroll that is correct, reproducible, and reconciles to declarations.

**Entities.** `employee`, `employment_contract`, `payroll_run`, `payslip`, `payslip_line`, `contribution_line`.

**Workflow.** A run is created for a period and locks the employee set. For each employee: gross components (base, allowances, overtime, bonuses) → taxable base → employee contributions → personal income tax on the remainder by bracket → statutory deductions → net. Employer contributions are computed alongside. The run goes `DRAFT → CALCULATED → APPROVED → POSTED`; `POSTED` payslips are immutable and generate obligations for contributions and withheld tax.

**Detections.** Net pay below the statutory minimum, negative net, contribution base not matching gross, an employee appearing in two runs for one period, material month-over-month swing in a component, duplicate bank detail across unrelated employees.

**AI.** Payroll Agent drafts and explains runs, attributes variances to components, and surfaces anomalies for the payroll officer. It does not compute the tax — the engine does.

---

## E. AI Invoice and Document Processing

**Purpose.** Convert any incoming document into structured, reviewable, deduplicated financial data.

**Supported inputs.** PDF (text layer or scanned), JPG, PNG, multi-page TIFF, and photographed receipts.

**Pipeline**

```
upload → virus/type check → store original (sha256) → OCR (text + layout)
       → field extraction (LLM or deterministic parser)
       → schema validation → business validation (VAT math, date sanity)
       → dedup detection → confidence scoring → review queue → human approval
```

**Extracted fields.** Document type, invoice number, issue/due dates, supplier name + VAT number + address, customer, currency, line items (description, qty, unit price, net, VAT rate, VAT amount), totals, payment method, IBAN.

**Validation rules.** `net + VAT = total` per line and in aggregate; VAT amount equals rate × net within tolerance; invoice number unique per supplier; date not in the future; supplier VAT number matches the required national format; currency consistent.

**Duplicate detection.** Two-tier: (1) exact hash of normalised fields (supplier, number, total, date); (2) fuzzy — trigram similarity on supplier + amount within 1% + dates within 7 days. Both produce a *possible duplicate* record with linked evidence.

**Human review.** The queue shows original document side-by-side with extracted fields, highlighting low-confidence spans and failing validations. Approve, correct-and-approve, reject, or re-run extraction.

**AI.** Invoice Agent only. Outputs are always proposals with confidence; below `0.75` on any money field the document cannot be auto-approved.

---

## F. AI Tax Assistant

**Purpose.** A grounded conversational interface over the user's own data and the published rule packs.

**Capabilities.** "How much tax do I owe this month?", "How much VAT can I deduct?", "What is my next deadline?", "Are there inconsistencies in my invoices?", "Prepare my tax declaration", "Why did my liability increase?"

**Architecture.** The Assistant Agent runs a bounded tool loop over **read-only** tools: `getObligations`, `getComputations`, `getVatSummary`, `getDeadlines`, `getRiskAlerts`, `searchRules`, `prepareDeclarationDraft`. Every numeric answer must originate from a tool result — the model may quote it, never derive it. Each answer includes: the figure, the period, the rule IDs and legal references, and links to the underlying records.

**Guardrails.** No advice beyond cited rules; explicit "this is not a substitute for professional advice" on interpretive questions; refusal to predict audit outcomes; never states that a person committed an offence; refuses to reveal another tenant's data (tenant ID is injected server-side and cannot be overridden by prompt).

---

## G. AI Fraud and Risk Detection

**Purpose.** Early, explainable warning signals for the taxpayer (self-correction) and for authorised institutional oversight.

**Signal families**

| Family | Example signal | Method |
| --- | --- | --- |
| Invoice | Duplicate claim, sequential-number gap, supplier inactive | Deterministic + fuzzy match |
| VAT | Refund pattern atypical for sector/period | Z-score vs peer cohort |
| Margin | Reported expenses ≈ income with no payroll | Ratio rules |
| Payroll | Contribution base ≠ gross, ghost-employee pattern | Deterministic |
| Timing | Backdated documents near period close | Deterministic |
| Behaviour | Repeated corrections, frequent re-extraction | Deterministic counters |

**Scoring.** Each signal contributes a weighted, capped score in `[0,100]` with a written rationale. Severity bands: `INFO < 30 ≤ LOW < 50 ≤ MEDIUM < 70 ≤ HIGH`. Scores decay with age.

**Hard limits, encoded in the domain model.** Records are named `risk_signal` and `risk_alert` — never "fraud". Vocabulary in the UI is "possible inconsistency" / "requires review". No automated penalty, no automatic reporting to authorities, no public flagging. Institutional visibility requires an active, audited data-sharing grant.

---

## H. Tax Payment Management

**Purpose.** From obligation to settled payment, with proof.

**Entities.** `obligation`, `payment_instruction`, `payment`, `payment_match`, `receipt`.

**Workflow.** Obligations aggregate by type/period/authority. A payment instruction carries the authority reference, amount, due date, and payment code. Actual money movement **always** requires (1) an explicit user authorisation action and (2) a payment-provider or bank integration; the platform never moves funds on its own. Uploaded confirmations are parsed and matched to obligations by amount + reference + date window; ambiguous matches go to a human queue. Receipts and transaction reports are generated as immutable PDFs.

**Detections.** Paid-but-not-declared, declared-but-unpaid past due, overpayment, duplicate payment, confirmation reused across obligations.

---

## I. Institutional and Municipal Dashboard

**Purpose.** Authorised officials get aggregate oversight and case tools — within the strict limits of their mandate.

**Entities.** `institution`, `data_sharing_grant`, `case`, `case_note`, `institution_report`.

**Features.** Collection statistics by tax type and municipality, outstanding obligations ageing, declaration filing rates, payment monitoring, taxpayer-support case management, AI risk alerts (aggregate + drill-down only inside the grant scope), municipality property-tax reporting, administrative audit log.

**Access model.** An institution user sees a taxpayer's data **only** when a `data_sharing_grant` exists: purpose, legal basis, scope (tax types, periods), granting authority, expiry, and revocation. Every access to taxpayer-level data writes an `audit_log` row of type `institution.access`. The dashboard is aggregate-first; drilling into a taxpayer is a separate, audited action.

---

## Cross-module behaviour

* **Notifications** are generated by domain events (obligation created, deadline approaching, extraction failed, declaration rejected, risk alert raised) and delivered in-app plus email/SMS adapters.
* **Reporting** reads only from read models, never from live write tables, so a report cannot slow the transactional path.
* **Accountant mode**: a firm tenant holds memberships across client tenants; the UI scopes every page to the active client and shows a client switcher; cross-client aggregate views are read-only.
