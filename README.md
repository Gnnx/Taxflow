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
| `infra/` | Docker Compose, Dockerfiles, Render blueprint, production hardening notes |
| `scripts/` | `dev.mjs`, `ai.mjs`, `reset-demo.mjs`, `release.mjs`, `bundle.mjs` (+ thin `.sh` wrappers) |
| `packaging/windows/` | Launchers shipped inside the portable Windows download |
| `docs/WINDOWS.md` | Running it on Windows, and what every error message means |
| `docs/DEPLOY.md` | Uploading it to a host, host requirements, cPanel/Passenger notes |
| `CHANGELOG.md` | Every released version and what shipped in it |

## 2. Run it locally

**On Windows, the short path needs nothing installed:** download
`taxflow-ai-<version>-windows-x64.zip` from
[the latest release](https://github.com/Gnnx/Taxflow/releases/latest), extract it, and
double-click **`TAXFLOW AI.cmd`**. Node, npm, the database and every dependency are inside
that folder; the app starts and your browser opens on its own. `ADD DESKTOP SHORTCUT.cmd`
puts an icon on the Desktop so later starts need no command prompt at all. Details:
[`docs/WINDOWS.md`](docs/WINDOWS.md).

From source — needs **Node 20+**; Python 3.10+ only for the AI service. The same three commands work in
PowerShell, cmd.exe, macOS and Linux — there is no bash step anywhere.

```bash
npm install            # Node workspaces (web + api)
npm run dev            # API :4000, AI service :8000, web :3000
```

`npm run dev` compiles the API, creates `services/ai/.venv` and installs the Python
dependencies on first run, then starts all three services with colour-coded logs. Ctrl-C
stops everything. Individual processes: `npm run dev:api`, `npm run dev:web`,
`npm run dev:ai`. Reset the demo data with `npm run reset:demo` (stop the API first).

Open <http://localhost:3000>. The web app proxies `/v1/*` to the NestJS API through its
own route handlers, so the browser only ever talks to one origin and the access token
never leaves an httpOnly cookie. The dev server binds `0.0.0.0`, so the *Network* address
it prints also works from a phone on the same Wi-Fi.

**Windows:** see [`docs/WINDOWS.md`](docs/WINDOWS.md) — it covers the prerequisites, the
execution-policy and PATH traps, port conflicts, and what every error message means. In
short: install Node LTS with *Add to PATH*, use a **normal** (not administrator) terminal,
then `npm install && npm run dev`.

Other commands:

```bash
npm test               # 117 API tests
npm run build          # production build of the API and the web app
npm start              # serve the production build on one port (server.mjs)
npm run website        # ready-to-run zip for a web host -> artifacts/
npm run bundle         # source zip, the host builds it -> artifacts/
npm run reset:demo     # wipe and re-seed the demo dataset
```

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

## 3. Put it on a URL

Build the upload package and hand it to any host with **Node 20+**:

```bash
npm run website                 # artifacts/taxflow-ai-<version>-website.zip — ready to run
npm run bundle                  # artifacts/taxflow-ai-<version>.zip — the host builds it
npm run bundle -- --with-build   # source + compiled API and web app
```

`npm run website` is the one for a host that should not build anything: compiled API,
compiled web app, production dependencies, `START.sh` inside. Unpack it, set the start
command to `node server.mjs` (or run `./START.sh`), attach a persistent disk — done. It is
attached to every release as `taxflow-ai-<version>-website.zip`, next to the Windows app.

On the host: unpack, `npm install`, `npm run build`, `npm start` — `server.mjs` starts the
API on a private port and serves the web app on `$PORT`, so there is one public URL and one
process. The full matrix of options:

| You have | Use |
| --- | --- |
| Render | `infra/render.yaml` blueprint — PostgreSQL, API, AI and web in one go |
| Railway / Fly / any Node host taking a zip | the **website** bundle + `node server.mjs` |
| A VPS | `infra/docker-compose.yml`, 4 services behind a TLS proxy |
| cPanel / Plesk with a Node.js runner | the `--with-build` bundle, startup file `server.mjs` |
| Static-only hosting | not possible — the app has a server |

Two honest constraints: the embedded PGlite database needs a persistent disk and a single
writer (use `DATABASE_URL` with PostgreSQL on a PaaS), and set `JWT_ACCESS_SECRET` /
`JWT_REFRESH_SECRET` or every restart signs everyone out. [`docs/DEPLOY.md`](docs/DEPLOY.md)
has the environment table, the cPanel notes and the failure modes.

### Opening the app while it runs in a sandbox

`npm run dev` binds all three services to `0.0.0.0`, so web on 3000 is reachable from
outside the machine — the sandbox preview pane shows it. Sign in with any demo account
below; the password is pre-filled.

## 4. Versions and releases

Every change or fix ships as a number. `CHANGELOG.md` is the running record and each
version has a GitHub release whose notes come from it.

```bash
npm run release -- patch "Fixed the duplicate invoice threshold"
npm run release -- minor "Adds multi-period VAT declarations"
npm run release -- 1.4.2 "Hotfix: receipt PDF page size"
```

The script runs the tests and the type check, bumps the manifests, the lockfile and the
generated `APP_VERSION` constants, moves the pending changelog entry under a dated
section, commits `chore(release): vX.Y.Z`, tags it, pushes, and publishes the release.
`GET /health` reports the running version, and the web app shows it in the sidebar and on
the login screen. CI runs on every push; the release workflow refuses a tag whose number
disagrees with the code. Details: [`docs/RELEASING.md`](docs/RELEASING.md).

## 5. Design principles

1. **Deterministic core, probabilistic shell.** All tax amounts, rates, deadlines and penalties come from signed, versioned rule packs. LLMs may only *read* engine output and explain it.
2. **Human-in-the-loop for anything consequential.** Extracted invoices, prepared declarations, and payment instructions require an explicit human approval recorded in the audit log.
3. **Least privilege by construction.** Every query is tenant-scoped; institutional access is grant-based, time-boxed, purpose-bound and audited.
4. **Explainability as a product feature.** Every number ships with the rule ID, legal reference, inputs and step-by-step derivation that produced it.
5. **Complements the state.** Integrations exist only through official APIs and written agreements; the platform is a taxpayer-side and institution-side assistant, not a tax authority.

## 6. Status

This repository contains a working vertical slice of Phases 1–2 plus the institutional scaffolding of Phase 3: authentication, tenancy, invoice ingestion with AI extraction, deterministic VAT/CIT/PIT/payroll/property-tax calculation, declarations, payments and reconciliation, risk scoring, the AI assistant, reporting, institutional dashboard, and audit trails.

The three services all run and talk to each other: uploading a PDF through the web
app stores it, the AI service extracts it (1,000+ characters of text, 0.95
confidence on the sample set), the proposal waits for human review, approval posts
to the ledger, and the computed VAT/PIT figures match the worked examples in
`docs/06-TAX-ENGINE.md` exactly.

## 7. Tests and verified numbers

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

### Payment plan and the internal health indicator

`/app/plan` (and the compact card on `/app`) answers the question every owner asks: **what do I pay, in what order, and what keeps my record clean?** The plan is built only from the organisation's own rows — obligations (overdue first, then the next 30 days), VAT periods computed but never declared, documents waiting for approval, and open risk signals — and every step carries its amount, its due date and one sentence on the consequence. The assistant answers the same question (`PAYMENT_PLAN` intent) with the same figures.

Alongside it the platform shows an **internal health indicator**, 0–100 with a band (`GOOD`, `WATCH`, `AT_RISK`) and the reasons pulling it down, each with its weight. It is TAXFLOW AI's own indicator: not a Tax Administration score, not a credit rating, and never sent anywhere. The screen says so, in both languages.

### Language

The interface, the assistant, notifications, risk signals, the report catalogue and the tax derivation are all served in the selected language. The web layer sends `x-locale` on every call; the API re-words stored records on read rather than rewriting history, so switching between Albanian and English never changes what was recorded.

Every computation also keeps its own derivation: each step records the rule code,
the legal reference and the expression that produced the figure, which is what the
UI shows when you open a computation.

## 8. Screens

`/app` position · `/app/invoices` upload + review queue · `/app/invoices/[id]` field-by-field review with the original document beside it · `/app/tax` compute, history and full derivation · `/app/declarations` prepare → review → approve → submit · `/app/property-tax` properties, bills and variances · `/app/payroll` employees, runs, payslips · `/app/payments` obligations, instructions, authorisation · `/app/plan` payment plan and internal health indicator · `/app/risk` advisory indicators · `/app/assistant` grounded chat with an evidence panel · `/app/reports` catalogue and CSV export · `/app/settings` tenant, members, roles · `/app/getting-started` first-run guide · `/app/audit` hash-chained log · `/institution` aggregate institutional view · `/admin` platform console (see below).

Albanian is the default language with English as a peer; the switch in the header
persists in a cookie and the assistant answers in the chosen language.

### The first-run guide

A corporate that has just been created has no invoices, no figures and no idea
where to click. Every workspace therefore carries `/app/getting-started` — what
the app does, the nine work areas, the first hour step by step, who may do what
and the practical questions — and the dashboard shows a progress card driven by
`GET /v1/onboarding`: upload → approve → compute → invite → declare, ticked off
from real counts. The card can be dismissed (remembered in the tenant's
`onboarding` setting), and the guide stays in the sidebar as **Guide**.

### The platform console (`/admin`)

`PLATFORM_ADMIN` is the one role that is not tied to a tenant, and `/admin` is
what it gets instead of a workspace. From there an administrator:

* **registers a corporate** — type, registered name, NUI, VAT registration,
  municipality, industry, plus the owner's name, email and (optionally) a first
  password. The tenant, the owner account, the membership, the default settings
  and a welcome notification are created in one transaction. The password handed
  over is temporary: the owner is asked to set their own at the first sign-in and
  the API serves nothing else until they do;
* **sees every organisation** with its owner, member count, document count and
  outstanding tax, filtered by name, NUI, owner email or status;
* **corrects an organisation's details** — **Edit** on any row opens the stored
  values and lets the administrator fix a wrong registered name, NUI, VAT number
  or flag, municipality, industry or the display name. Only the fields that change
  are written, each recorded in the audit chain with the value it had before; the
  kind of organisation, its members and its data (documents, computations,
  declarations) are out of reach, and a correction never rewrites documents that
  were already issued;
* **suspends or reactivates** an organisation — a suspended organisation keeps
  every row it owns but can no longer sign in or call the API (`TENANT_SUSPENDED`);
* **deletes a corporate completely** — the confirmation screen lists exactly what
  will go (documents, ledger, computations, declarations, payroll, property,
  obligations, payments, notifications) and which accounts will be disabled, then
  requires the organisation's name to be typed. Everything is removed in one
  transaction, the stored files are cleared from disk, and an
  `organisation.deleted` entry stays in the audit chain under the administrator's
  name;
* **reads the audit trail** of these actions, which is written into the affected
  organisation's hash chain with the administrator's identity.

What it deliberately cannot do is open a client's invoices, documents or tax
computations: cross-tenant reads need a time-boxed support grant, not a role.

`admin@taxflow.example` / `Taxflow!2026` is the seeded platform administrator.
