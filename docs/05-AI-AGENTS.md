# 05 — AI Agent Architecture

## 1. The determinism boundary

```
             ┌───────────────────────────── probabilistic ─────────────────────────────┐
 documents → │ OCR → field extraction → classification → narration → prioritisation    │ → proposals
             └─────────────────────────────────────────────────────────────────────────┘
             ┌───────────────────────────── deterministic ──────────────────────────────┐
 rules     → │ validation → tax engine → obligation → declaration → reconciliation      │ → official figures
             └─────────────────────────────────────────────────────────────────────────┘
```

* **A model may never produce a number that ends up in a tax field, a payment amount, or a declaration total.** Those come from the engine.
* A model may produce *candidate* field values for a document, always with confidence and evidence, always subject to human approval.
* Every model invocation is recorded: model id, provider, prompt hash, token counts, latency, output hash. Model changes are versioned and rolled back by config, not deploy.

## 2. Agents

| # | Agent | Input | Tool access | Output | Autonomy |
| --- | --- | --- | --- | --- | --- |
| 1 | **Invoice Agent** | Document bytes, OCR text | none (pure) | `ExtractedInvoice` proposal + confidence + evidence spans | Suggests only; cannot approve |
| 2 | **Tax Agent** | Tenant id, tax type, period | `getLedgerSummary`, `getRulePack` (**engine, not model, computes**) | Explanation of an engine result, derivation narration | Explains only |
| 3 | **Payroll Agent** | Employees, contracts, period | `getPayrollDraft`, `getRulePack` | Variance narrative, anomaly candidates | Explains; run must be approved by human |
| 4 | **Property Tax Agent** | Property, valuation, municipal table | `getPropertyBill`, `recomputePropertyTax` | Bill explanation, variance narrative | Explains only |
| 5 | **Audit Agent** | Ledger, documents, payroll, VAT | `querySignals`, `fuzzyMatchInvoices` | `RiskSignal[]` with rationale | Raises alerts only |
| 6 | **Compliance Agent** | Obligations, calendar, rule packs | `getDeadlines`, `getObligationStatus` | Reminders, upcoming-change notices | Notifies only |
| 7 | **Reporting Agent** | Read models | `getAggregates`, `renderReport` | Report drafts + commentary | Drafts; human publishes |
| 8 | **Assistant Agent** | User message + tenant context | all read-only tools above | Grounded answer + citations + tool trace | Answers; may *draft* declarations for approval |

## 3. Orchestration

```mermaid
flowchart TB
    U[User message] --> A[Assistant Agent<br/>planner]
    A -->|tool call| T1[getObligations]
    A -->|tool call| T2[getComputations]
    A -->|tool call| T3[searchRules]
    A -->|delegation| SA[Specialist Agent<br/>Tax / Payroll / Property]
    SA -->|tool call| T2
    SA --> RES[Structured result]
    T1 & T2 & T3 & RES --> C[Composer]
    C --> G{Grounding check<br/>every number maps to a tool result?}
    G -->|no| R[Regenerate or refuse]
    G -->|yes| OUT[Answer + citations]
```

The assistant is a **bounded ReAct loop**: maximum 6 tool calls, 12 s wall clock, no tool that mutates money or legal state, and a mandatory grounding check that every numeric token in the answer appears in a tool result (or is a formatted version of one). If the check fails, the answer is suppressed and replaced with a safe extract plus a link to the record.

## 4. Prompt and context discipline

* Context is assembled server-side from the *authenticated* principal. Tenant ID, role and permitted resource IDs cannot be influenced by user text.
* Retrieved rule text is always accompanied by `rule_id`, `legal_reference`, `effective_from`, pack version.
* User-supplied document text is inserted inside delimited data blocks and never interpreted as instructions; the system prompt states that document content is untrusted data.
* Retrieved content that attempts to issue instructions (prompt injection) is logged as a `risk_signal` of category `SECURITY`.

## 5. Guardrails (implemented, not aspirational)

1. **No legal invention.** If the answer requires a rate, threshold, deadline or formula not present in the active rule pack, the assistant must say it cannot confirm and point to the rule catalogue.
2. **No accusations.** Vocabulary restricted to "possible inconsistency", "requires review". Any output containing a fraud accusation phrasing is blocked by a post-filter.
3. **No cross-tenant leakage.** Tool results are pre-scoped; the model never receives another tenant's identifiers.
4. **No silent confidence.** Extraction below threshold surfaces as "needs review", never auto-approved.
5. **Human approval gates.** Declarations, payroll posting, payments, and document approval are all human actions recorded in the audit log.
6. **Kill switch.** `feature_flags.ai_assistant`, `feature_flags.ai_extraction` disable the AI paths and fall back to manual/deterministic behaviour within one request.
7. **PII minimisation.** Personal IDs and bank accounts are redacted before any external LLM call; local mode sees them because it never leaves the deployment.

### 5.1 The payment-plan intent

`PAYMENT_PLAN` answers the question a corporate actually asks: *what do I have to pay, in what order, and what keeps me out of trouble with the state?* It is detected from the question ("çka duhet të paguaj", "plan pagese", "how do I keep my score", "probleme me shtetin") **before** the narrower obligation and deadline intents, and it is answered from one tool call, `getPaymentPlan` → `GET /v1/compliance/plan`.

The answer is deliberately ordered rather than summarised: overdue obligations first, then what falls due in the next 30 days, then unfiled periods, then documents awaiting approval, then open signals — each with its amount, its due date and one sentence on the consequence. It closes with the two habits that keep a record clean (never pass a due date, never leave invoices unapproved) and states the internal health indicator as *the platform's own*, scored 0–100 with the reasons that pull it down. The indicator is never described as a Tax Administration score, a credit rating or anything reported to a third party.

Both composers implement this intent — `apps/api/src/assistant/compose.ts` and `services/ai/app/assistant.py` — because the API falls back to its own composer when the AI service is unavailable or an answer fails the grounding check. Both write in the request locale, and every figure in the answer comes from the plan bundle so the grounding check can verify it (including `health.scale`, the denominator of "87/100").

## 6. Model strategy

| Task | Local (default, no key) | Hosted upgrade |
| --- | --- | --- |
| OCR | PDF text layer extraction + image heuristic | Managed OCR (Azure Document Intelligence / Textract) |
| Field extraction | Deterministic regex/layout parser with label matching | LLM with JSON schema + few-shot invoice exemplars |
| Classification | Keyword + supplier history | Embedding k-NN over approved history |
| Assistant | Template + rule retrieval + tool results | LLM-following-tools with grounding check |
| Anomaly scoring | Statistical rules + z-scores | Isolation Forest / gradient boosting on tenant history |

The interface is identical in both modes, so the platform is demonstrable and testable offline and improves when a provider is configured.

## 7. Evaluation

* **Extraction**: golden set of 200 real (anonymised) Kosovo invoices; metrics = field-level exact match and money-field pass rate; regression gate at 0.5%.
* **Assistant**: 120 question/answer pairs with expected tool traces; metrics = grounding rate (must be 100%), citation correctness, refusal correctness.
* **Risk**: precision/recall on labelled historical cases with a mandated high-precision posture; alerts are advisory so recall matters more than precision, but volume is capped per tenant per month.
* **Drift**: weekly shadow run of the current model against the recorded corpus; a divergence above threshold blocks promotion.
