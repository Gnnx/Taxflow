# TAXFLOW AI — Intelligent Tax Automation

> AI-assisted tax automation for Kosovo — built to complement, never replace, the institutions that administer tax.

TAXFLOW AI is a multi-tenant SaaS platform that automates bookkeeping-adjacent tax work for citizens, businesses, accountants, and (with explicit authorisation) municipalities. It computes every official figure through a **deterministic, version-controlled tax rules engine** — the AI layer explains, extracts, and prioritises, but never invents a rate or a legal requirement.

---

## 1. What is in this repository

| Path | Contents |
| --- | --- |
| `docs/01-ARCHITECTURE.md` | Platform architecture, component interactions, deployment topology |
| `docs/02-MODULES.md` | Every functional module (A–I) in detail |
| `docs/03-DATABASE.md` | PostgreSQL schema, relationships, ERD, retention |
| `docs/04-RBAC.md` | Roles, permissions, access scoping, institutional access model |
| `docs/05-AI-AGENTS.md` | The eight specialised agents, orchestration and guardrails |
| `docs/06-TAX-ENGINE.md` | Deterministic tax engine, rule packs, worked calculations |
| `docs/07-API.md` | REST API architecture and endpoint reference |
| `docs/08-UX.md` | Information architecture, screen layouts, i18n |
| `docs/09-SECURITY.md` | Threat model, controls, audit, data protection |
| `docs/10-ROADMAP.md` | Delivery phases, staffing, risks, go-live checklist |
| `apps/web` | Next.js 15 application (UI + BFF) — Albanian/English |
| `apps/api` | NestJS core platform API (domain, auth, tax engine, persistence) |
| `services/ai` | Python/FastAPI AI service (OCR, extraction, assistant, anomaly features) |
| `infra/` | Docker Compose, Dockerfiles, production hardening notes |

## 2. Run it locally

```bash
npm install            # Node workspaces (web + api)
npm run dev            # builds the API, then starts AI (:8000), API (:4000) and web (:3000)
```

`npm run dev` creates `services/ai/.venv` and installs the Python dependencies on
first run. Individual processes: `npm run dev:ai`, `npm run dev:api`, `npm run dev:web`.
Reset the demo data with `bash scripts/reset-demo.sh`.

Open <http://localhost:3000>. The web app proxies `/v1/*` to the NestJS API through
its own route handlers, so the browser only ever talks to one origin and the access
token never leaves an httpOnly cookie.

The API needs no external services: it runs on embedded PGlite with the data in
`apps/api/.data` (documents included) and migrates + seeds itself on first boot.
Point `DATABASE_URL` at PostgreSQL to use a real server.

Seeded demo accounts (password `Taxflow!2026`):

| Role | Email |
| --- | --- |
| Business owner (SME, VAT + payroll + property) | `besnik.gashi@example.com` |
| Accountant (firm role, senior) | `lirije.berisha@example.com` |
| Citizen (personal tax + property tax) | `arta.krasniqi@example.com` |
| Municipal officer (institutional view) | `officer@prishtina.gov.example` |
| Tax administration auditor | `auditor@atk.gov.example` |
| Platform administrator | `admin@taxflow.example` |

No external API keys are required: the AI service ships with a deterministic local extractor and assistant so the platform is fully functional offline. Set `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` (and `AI_PROVIDER`) to route extraction and explanation through a hosted LLM.

## 3. Design principles

1. **Deterministic core, probabilistic shell.** All tax amounts, rates, deadlines and penalties come from signed, versioned rule packs. LLMs may only *read* engine output and explain it.
2. **Human-in-the-loop for anything consequential.** Extracted invoices, prepared declarations, and payment instructions require an explicit human approval recorded in the audit log.
3. **Least privilege by construction.** Every query is tenant-scoped; institutional access is grant-based, time-boxed, purpose-bound and audited.
4. **Explainability as a product feature.** Every number ships with the rule ID, legal reference, inputs and step-by-step derivation that produced it.
5. **Complements the state.** Integrations exist only through official APIs and written agreements; the platform is a taxpayer-side and institution-side assistant, not a tax authority.

## 4. Status

This repository contains a working vertical slice of Phases 1–2 plus the institutional scaffolding of Phase 3: authentication, tenancy, invoice ingestion with AI extraction, deterministic VAT/CIT/PIT/payroll/property-tax calculation, declarations, payments and reconciliation, risk scoring, the AI assistant, reporting, institutional dashboard, and audit trails.

The three services all run and talk to each other: uploading a PDF through the web
app stores it, the AI service extracts it (1,000+ characters of text, 0.95
confidence on the sample set), the proposal waits for human review, approval posts
to the ledger, and the computed VAT/PIT figures match the worked examples in
`docs/06-TAX-ENGINE.md` exactly.

## 5. Tests and verified numbers

```bash
npm test                     # vitest: tax kernel, payroll, property, dates, money, grounding
```

The suite pins the documented benchmarks so a rule or rounding change is caught:

| Check | Expected |
| --- | --- |
| VAT: sales €10,000 @18% + €2,000 @8%, purchases €4,000 @18%, €500 representation | **€1,240.00** payable, €1,960.00 output VAT, €720.00 credited, €90.00 blocked |
| Payroll: gross €1,500 | pension €75.00, PIT €82.00, **net €1,343.00**, employer cost €1,575.00 |
| CIT: taxable profit €125,000 at 10% | €12,500.00 |
| Property: €96,000 commercial at 0.2% | €192.00 |
| Assistant grounding | invented figures rejected; locale-formatted money, dates and derived deltas accepted |

Every computation also keeps its own derivation: each step records the rule code,
the legal reference and the expression that produced the figure, which is what the
UI shows when you open a computation.

## 6. Screens

`/app` position · `/app/invoices` upload + review queue · `/app/invoices/[id]` field-by-field review with the original document beside it · `/app/tax` compute, history and full derivation · `/app/declarations` prepare → review → approve → submit · `/app/property-tax` properties, bills and variances · `/app/payroll` employees, runs, payslips · `/app/payments` obligations, instructions, authorisation · `/app/risk` advisory indicators · `/app/assistant` grounded chat with an evidence panel · `/app/reports` catalogue and CSV export · `/app/settings` tenant, members, roles · `/app/audit` hash-chained log · `/institution` aggregate institutional view.

Albanian is the default language with English as a peer; the switch in the header
persists in a cookie and the assistant answers in the chosen language.
