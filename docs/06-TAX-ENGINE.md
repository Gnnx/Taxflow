# 06 — Tax Calculation Engine Design

The engine exists so that a figure produced in 2029 for fiscal year 2026 can be reproduced byte-for-byte, with the same legal basis. That requirement drives every design decision below.

## 1. Principles

1. **Rules are data, versioned and signed.** Rates, brackets, thresholds, caps, deadlines and formulas live in `rule_packs` + `tax_rules`, not in `if` statements.
2. **The kernel is pure.** `compute(input, pack) → result`. No I/O, no clock, no randomness, no locale dependence. Deterministic and unit-testable at every step.
3. **Date-effective resolution.** A computation always resolves the pack that was in force on the period it covers, not the pack that is current today.
4. **Immutability.** An `ACTIVE` pack can never be edited; a change means a new version. Every computation stores `rule_pack_id` **and** `rule_pack_hash`, so a later tamper is detectable.
5. **Explainability is part of the return type.** `TaxResult.steps[]` is not a debug log; it is the user-facing derivation.
6. **No silent defaults.** A missing rule is an error (`RULE_MISSING`), never an assumed value.

## 2. Rule pack structure

```jsonc
{
  "jurisdiction": "XK",
  "version": "2026.1",
  "effectiveFrom": "2026-01-01",
  "effectiveTo": null,
  "verification": "DRAFT_UNVERIFIED",     // → LEGALLY_VERIFIED after advisor sign-off
  "legalRefs": [
    { "law": "Ligji Nr. 05/L-037 për Tatimin mbi Vlerën e Shtuar", "articles": ["art. 27", "art. 32"] }
  ],
  "rules": [
    { "code": "VAT_STANDARD_RATE", "taxType": "VAT", "kind": "RATE", "params": { "rate": 0.18 },
      "legalReference": "05/L-037 art. 27", "verification": "LEGALLY_VERIFIED" },
    { "code": "VAT_REDUCED_RATE",  "taxType": "VAT", "kind": "RATE", "params": { "rate": 0.08 },
      "legalReference": "05/L-037 art. 28", "verification": "LEGALLY_VERIFIED" },
    { "code": "PIT_ANNUAL_BRACKETS", "taxType": "PIT", "kind": "BRACKET",
      "params": { "brackets": [
        { "upTo": 1920,  "rate": 0.00 },
        { "upTo": 7680,  "rate": 0.04 },
        { "upTo": 25200, "rate": 0.08 },
        { "upTo": null,  "rate": 0.10 } ] },
      "legalReference": "05/L-028 art. 9", "verification": "PENDING_REVIEW" }
  ]
}
```

Rule kinds: `RATE`, `BRACKET`, `THRESHOLD`, `DEDUCTION_CAP`, `CONTRIBUTION`, `DEADLINE`, `EXEMPTION`, `NON_DEDUCTIBLE`, `INTEREST`.

Each rule carries its own `verification` flag. The UI renders a badge on any figure that depends on a `PENDING_REVIEW` or `DRAFT_UNVERIFIED` rule, and declarations built on unverified rules cannot be submitted in production until an advisor signs the pack.

## 3. Seeded Kosovo rule pack (v2026.1) — implementation reference

| Code | Kind | Value | Legal reference | Verification |
| --- | --- | --- | --- | --- |
| `VAT_STANDARD_RATE` | RATE | 18% | Law 05/L-037 art. 27 | VERIFIED |
| `VAT_REDUCED_RATE` | RATE | 8% | Law 05/L-037 art. 28 | VERIFIED |
| `VAT_REGISTRATION_THRESHOLD` | THRESHOLD | €30,000 / 12 months | Law 05/L-037 art. 8 | VERIFIED |
| `VAT_FILING_DEADLINE` | DEADLINE | 20th of following month | Law 05/L-037 art. 41 | PENDING_REVIEW |
| `CIT_STANDARD_RATE` | RATE | 10% | Law 06/L-105 art. 8 | VERIFIED |
| `CIT_SMALL_TAXPAYER_RATE` | RATE | 3% up to €50,000 turnover | Law 06/L-105 art. 9 | PENDING_REVIEW |
| `CIT_LOSS_CARRYFORWARD_YEARS` | THRESHOLD | 6 years | Law 06/L-105 art. 14 | PENDING_REVIEW |
| `CIT_ANNUAL_DEADLINE` | DEADLINE | 31 March | Law 06/L-105 art. 20 | VERIFIED |
| `PIT_MONTHLY_BRACKETS` | BRACKET | 0–160 @0%, 160–640 @4%, 640–2,100 @8%, >2,100 @10% | Law 05/L-028 art. 9 | PENDING_REVIEW |
| `PIT_ANNUAL_BRACKETS` | BRACKET | 0–1,920 @0%, 1,920–7,680 @4%, 7,680–25,200 @8%, >25,200 @10% | Law 05/L-028 art. 9 | PENDING_REVIEW |
| `PENSION_EMPLOYEE_RATE` | CONTRIBUTION | 5% of gross | Law 04/L-131 | VERIFIED |
| `PENSION_EMPLOYER_RATE` | CONTRIBUTION | 5% of gross | Law 04/L-131 | VERIFIED |
| `PAYROLL_FILING_DEADLINE` | DEADLINE | 15th of following month | Law 03/L-222 art. 41 | PENDING_REVIEW |
| `PIT_ANNUAL_DEADLINE` | DEADLINE | 31 March | Law 05/L-028 art. 21 | VERIFIED |
| `PROPERTY_RATE_RESIDENTIAL` | RATE | municipal 0.05%–0.30% | Law 06/L-016 art. 9 | PENDING_REVIEW |
| `PROPERTY_RATE_COMMERCIAL` | RATE | municipal 0.05%–0.50% | Law 06/L-016 art. 9 | PENDING_REVIEW |
| `PROPERTY_RATE_AGRICULTURAL` | RATE | 0.20% | Law 06/L-016 art. 9 | PENDING_REVIEW |
| `PROPERTY_RATE_CONSTRUCTION_LAND` | RATE | 0.40% | Law 06/L-016 art. 10 | PENDING_REVIEW |
| `PROPERTY_PRIMARY_RESIDENCE_EXEMPTION` | EXEMPTION | first 200 m² | Law 06/L-016 art. 11 | PENDING_REVIEW |
| `LATE_PAYMENT_INTEREST_MONTHLY` | INTEREST | 0.5% / month | Law 03/L-222 art. 84 | PENDING_REVIEW |
| `LATE_FILING_PENALTY` | INTEREST | €100 per unfulfilled obligation | Law 03/L-222 art. 81 | PENDING_REVIEW |

`VERIFIED` means the value is settled in the cited primary legislation and was confirmed during seeding. `PENDING_REVIEW` means the figure is the current administrative practice and **must** be confirmed against the consolidated law or the Tax Administration's published guidance by a licensed professional before a pack is marked `LEGALLY_VERIFIED` and used in production. This distinction is deliberate: the platform must never present an unconfirmed value as authoritative.

## 4. Computation pipeline

```mermaid
flowchart LR
    A[Request<br/>taxType, period, tenant] --> B[Resolve pack<br/>date-effective + active]
    B --> C[Load rule set<br/>by taxType]
    C --> D[Normalise inputs<br/>money → cents, dates → period]
    D --> E[Validate inputs<br/>prices, currency, period lock]
    E --> F[Evaluate<br/>line → subtotal → adjustments → total]
    F --> G[Produce steps<br/>with rule codes + refs]
    G --> H[Persist immutable snapshot<br/>+ pack hash]
    H --> I[Return TaxResult]
```

### 4.1 VAT

```
outputVat   = Σ (sale.net × rate(sale.category))
inputVat    = Σ (purchase.net × rate) for purchases where deductible = true
netPayable  = outputVat − inputVat
if netPayable < 0 → creditCarryForward = |netPayable|, payable = 0
```

Deductibility predicate (deterministic): supplier VAT-registered, valid VAT number, invoice not marked non-deductible by category rule (`NON_DEDUCTIBLE` rules cover representation, passenger vehicles), and the document is approved.

### 4.2 Corporate income tax

```
accountingProfit = revenue − deductibleExpenses
taxableProfit    = accountingProfit + nonDeductible − lossCarryForward(≤ cap, ≤ n years)
rate             = turnover ≤ smallTaxpayerThreshold ? smallRate : standardRate
citDue           = max(0, taxableProfit × rate) − prepaymentsPaid
```

### 4.3 Personal income tax (annual)

Progressive application over bracket slices:

```
remaining = taxableIncome
for each bracket in ascending order:
    slice = min(remaining, bracket.upTo − previousUpTo)
    tax  += slice × bracket.rate
    remaining -= slice
if remaining > 0: tax += remaining × lastBracket.rate
```

Employment withholding uses the same algorithm with `PIT_MONTHLY_BRACKETS` and credits withheld amounts in the annual reconciliation.

### 4.4 Payroll (per employee)

```
gross                       = base + allowances + overtime + bonus
employeePension             = round(gross × 5%)
taxableBase                 = gross − employeePension
incomeTax                   = monthlyBrackets(taxableBase)
net                         = gross − employeePension − incomeTax − otherDeductions
employerPension             = round(gross × 5%)
totalEmployerCost           = gross + employerPension
```

Rounding is half-up to 2 decimals at each documented boundary, applied in a fixed order, and recorded in `steps[]` so a reviewer can reproduce it.

### 4.5 Property tax

```
base       = valuationBase × ownershipShare
exemptM2   = primaryResidence ? min(area, 200) : 0
taxableArea= max(0, area − exemptM2)
assessed   = round(base × rate(category, municipality, zone, year) × (taxableArea / area))
```

If the uploaded official bill differs from `assessed` by more than €1.00, the engine emits an `INCONSISTENCY` finding with both figures and both derivations — it never overwrites the official bill, which remains the legal document.

## 5. Worked example — monthly VAT

Inputs: sales €10,000 net at 18% and €2,000 at 8%; purchases €4,000 at 18% deductible; €500 representation (non-deductible).

| Step | Computation | Amount |
| --- | --- | --- |
| Output VAT (18%) | 10,000 × 0.18 | €1,800.00 |
| Output VAT (8%) | 2,000 × 0.08 | €160.00 |
| Input VAT deductible | 4,000 × 0.18 | €720.00 |
| Input VAT blocked | representation per `VAT_NON_DEDUCTIBLE_REPRESENTATION` | €0.00 |
| Net payable | 1,960 − 720 | **€1,240.00** |
| Deadline | 20th of following month (`VAT_FILING_DEADLINE`) | — |

## 6. Worked example — payroll

Gross €1,500:

| Step | Computation | Amount |
| --- | --- | --- |
| Employee pension 5% | 1,500 × 0.05 | €75.00 |
| Taxable base | 1,500 − 75 | €1,425.00 |
| PIT 0% band | 160 × 0 | €0.00 |
| PIT 4% band | (640 − 160) × 0.04 | €19.20 |
| PIT 8% band | (1,425 − 640) × 0.08 | €62.80 |
| PIT total | | €82.00 |
| Net | 1,500 − 75 − 82 | **€1,343.00** |
| Employer pension 5% | 1,500 × 0.05 | €75.00 |
| Employer cost | 1,500 + 75 | €1,575.00 |

## 7. Versioning and change control

1. Draft pack created by a tax specialist → `DRAFT`.
2. Automated diff against the previous pack, with a mandatory reviewer checklist for every changed rule.
3. Second reviewer (four-eyes) approval → `LEGALLY_VERIFIED`.
4. Publication makes it `ACTIVE` from `effective_from`; the previous pack's `effective_to` is set — never edited otherwise.
5. Recomputations of historical periods continue to use their original pack; a "recompute under current law" action is explicit, produces a *new* computation, and never mutates the old one.
6. A monthly safe-check compares engine output against declared figures; a divergence above tolerance raises a `rulepack.drift` alert.

## 8. Test strategy

* Golden-file tests: for each tax type, a matrix of inputs across bracket boundaries, zero/negative amounts, rounding edges, leap years and period ends.
* Property tests: monotonicity (more income never lowers tax in a progressive system), idempotence, and `Σ line amounts = total` for every result.
* Cross-checks: every `steps[]` entry recomputed independently must equal the reported value.
* Regression corpus: real anonymised tenant periods pinned to expected outputs; any change in output requires an approved rationale.
