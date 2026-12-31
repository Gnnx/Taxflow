# 01 — Platform Architecture

## 1. Goals and constraints

| Goal | Architectural consequence |
| --- | --- |
| Correct tax math | Tax rules are data, not code paths: versioned rule packs + a pure evaluation kernel |
| Auditability | Append-only audit log written in the same transaction as the mutation |
| Multi-tenancy | Tenant ID on every row, enforced at repository level and by PostgreSQL RLS in production |
| Separation of AI | AI runs in its own service with no database credentials and no write path to financial tables |
| Complement the state | All institutional data flows are modelled as explicit, revocable *data-sharing grants* |
| Scale to institutions | Stateless API tier, queue-based background work, read replicas for reporting |

## 2. System context

```mermaid
flowchart TB
    subgraph Users
        C[Citizen]
        B[Business user]
        A[Accountant / firm]
        M[Municipal officer]
        P[Platform admin]
    end

    subgraph TAXFLOW
        W[Web app<br/>Next.js 15 · UI + BFF]
        API[Core API<br/>NestJS · domain + tax engine]
        AI[AI service<br/>FastAPI · OCR · extraction · assistant]
        Q[(Job queue<br/>Redis + BullMQ)]
        DB[(PostgreSQL<br/>transactional core)]
        S3[(Object storage<br/>documents, encrypted)]
        SEARCH[(pgvector / OpenSearch<br/>rule + document embeddings)]
    end

    subgraph External["Authorised external systems"]
        ATK[Tax Administration<br/>official API]
        MUN[Municipal systems<br/>property tax]
        BANK[Bank / payment provider]
        OCR[OCR engine]
        LLM[LLM provider]
    end

    C & B & A & M & P --> W
    W -->|HTTPS · httpOnly session cookie| API
    API -->|internal mTLS| AI
    API --> DB
    API --> Q
    API --> S3
    API --> SEARCH
    AI --> OCR
    AI --> LLM
    Q --> API
    API -.->|only via written agreement| ATK
    API -.->|only via written agreement| MUN
    API -.->|payment provider SDK| BANK
    AI --> SEARCH
```

## 3. Layer decomposition

### 3.1 Presentation — `apps/web` (Next.js 15, App Router)

* Server Components render dashboards; Client Components handle interaction.
* **BFF pattern**: the browser calls only same-origin `/api/*` routes. Next route handlers attach the session, forward to the core API and normalise errors. Tokens live in `httpOnly`, `SameSite=Lax`, `Secure` cookies — never in JavaScript-readable storage.
* Locale routing via cookie (`sq` default, `en`), dictionary-based i18n with no runtime i18n dependency.
* Design system in `apps/web/src/components/ui` (cards, tables, badges, charts drawn as inline SVG — no chart library weight).

### 3.2 Application core — `apps/api` (NestJS)

Modular monolith, one deployable, strict module boundaries (a module may only import another's exported service):

| Module | Responsibility |
| --- | --- |
| `AuthModule` | Registration, login, refresh rotation, TOTP MFA, session revocation |
| `IdentityModule` | Users, memberships, tenants, invitations |
| `RbacModule` | Permission evaluation (`role → permission` + resource/ABAC checks) |
| `TaxRulesModule` | Rule pack storage, versioning, activation, lookup |
| `TaxEngineModule` | Pure calculation kernel (no I/O) |
| `InvoiceModule` | Document ingestion, extraction review, categorisation, dedup |
| `LedgerModule` | Revenue/expense entries derived from approved documents |
| `DeclarationModule` | Declaration assembly, review, approval, submission records |
| `PayrollModule` | Employees, payroll runs, payslips, contributions |
| `PropertyTaxModule` | Properties, bills, payments, municipality rate tables |
| `PaymentModule` | Obligations, payment instructions, confirmation matching |
| `RiskModule` | Deterministic + statistical anomaly signals, alerts, case notes |
| `AssistantModule` | Conversation orchestration, tool calls into other modules (read-only) |
| `ReportingModule` | Aggregations, report definitions, exports |
| `InstitutionModule` | Municipal/institutional dashboards, grants, case management |
| `NotificationModule` | Reminders, deadlines, in-app notifications |
| `AuditModule` | Append-only audit trail, query and export |
| `StorageModule` | Signed URL issuance, object metadata, encryption envelopes |
| `AiClientModule` | Typed client for the AI service (timeouts, retries, circuit breaker) |

**Why a modular monolith and not microservices on day one:** transactional integrity across documents → ledger → declaration → obligation is the core of the product; distributing it would force sagas before the domain is stable. The module boundaries and the queue seam keep extraction, payroll, and reporting independently extractable later.

### 3.3 Intelligence — `services/ai` (FastAPI)

Stateless HTTP service. Receives bytes and context, returns structured proposals. **It has no database credentials, no write access, and no signing keys.** Every response carries `confidence`, `evidence` and `model` metadata so the core can gate on it.

| Endpoint | Purpose |
| --- | --- |
| `POST /v1/extract/invoice` | OCR + layout + field extraction → `ExtractedInvoice` |
| `POST /v1/assistant/answer` | Grounded Q&A over supplied context bundle (rule citations required) |
| `POST /v1/risk/score` | Feature-based anomaly scoring (Isolation-Forest-style local model) |
| `POST /v1/classify/expense` | Account-code and VAT-category suggestion |
| `GET /healthz` | Liveness + provider mode |

### 3.4 Data

* **PostgreSQL** — single source of truth. See `03-DATABASE.md`.
* **Object storage** — original documents, immutable, per-tenant prefix, server-side encryption with tenant-scoped key material, signed URLs valid for 5 minutes.
* **Redis + BullMQ** — OCR/extraction jobs, reminder scheduling, report generation, integration sync.
* **pgvector** (production) — embeddings of rule text and processed documents for assistant retrieval.

## 4. Request flows

### 4.1 Login

```mermaid
sequenceDiagram
    participant U as Browser
    participant W as Next BFF
    participant A as Core API
    participant D as PostgreSQL
    U->>W: POST /api/auth/login {email, password, totp?}
    W->>A: POST /v1/auth/login
    A->>D: SELECT user, memberships
    A->>A: bcrypt verify → mint access (15m) + refresh (30d, rotating)
    A->>D: INSERT audit_log(login.success)
    A-->>W: tokens + principal
    W-->>U: Set-Cookie (httpOnly) + redirect /app
```

### 4.2 Invoice ingestion → approved ledger entry

```mermaid
sequenceDiagram
    participant U as User
    participant W as Next BFF
    participant A as Core API
    participant O as Object storage
    participant Q as Queue
    participant I as AI service
    U->>W: upload PDF/JPG/PNG
    W->>A: multipart
    A->>O: store encrypted original (sha256 recorded)
    A->>A: INSERT document(status=RECEIVED)
    A->>Q: enqueue extract job
    A-->>U: 202 + document id
    Q->>I: POST /v1/extract/invoice
    I-->>Q: fields + confidence + evidence
    Q->>A: persist extraction, status=NEEDS_REVIEW
    A->>A: dedup check (supplier+number+amount, fuzzy) → flag
    U->>W: review & approve (human approval)
    W->>A: POST /v1/documents/:id/approve
    A->>A: create ledger entry + VAT line (deterministic split)
    A->>A: audit_log(document.approved) + recompute obligations
```

### 4.3 Tax calculation (deterministic)

```mermaid
sequenceDiagram
    participant U as User
    participant A as Core API
    participant R as TaxRules
    participant E as TaxEngine
    U->>A: POST /v1/tax/compute {type, period, jurisdiction}
    A->>R: resolve active rule pack (date-effective, verified)
    R-->>A: pack v2026.1 (hash, legal refs)
    A->>E: compute(inputs, pack)
    E-->>A: result {lines, total, derivation steps}
    A->>A: persist computation (immutable snapshot)
    A-->>U: amount + explanation + rule citations
```

The engine is a pure function: `compute(input: TaxInput, pack: RulePack) => TaxResult`. No database access, no clock, no randomness — therefore exhaustively testable and reproducible years later.

## 5. Cross-cutting concerns

| Concern | Implementation |
| --- | --- |
| Configuration | Typed env load with fail-fast validation at boot |
| Errors | `ProblemDetail`-shaped JSON `{type,title,status,detail,code,traceId}` |
| Correlation | `x-request-id` propagated web → api → ai, logged everywhere |
| Rate limiting | Per-IP and per-principal token buckets on auth and assistant routes |
| Idempotency | `Idempotency-Key` on all POSTs that create money-adjacent records |
| Background work | BullMQ queues with exponential backoff, dead-letter inspection |
| Migrations | Ordered SQL files, applied in a transaction, checksum-guarded |
| Feature flags | `feature_flags` table read per request, cached 30 s |
| Observability | Structured JSON logs, RED/USE metrics, OpenTelemetry traces, alert on engine mismatch |

## 6. Deployment topology (production)

```mermaid
flowchart LR
    CDN[CDN + WAF] --> LB[Load balancer / ingress]
    LB --> W1[web ×2]
    LB --> A1[api ×3]
    A1 --> PG[(PostgreSQL primary)]
    PG --> R1[(read replica: reporting)]
    A1 --> RD[(Redis cluster)]
    A1 --> OBJ[(Object storage)]
    A1 --> AI1[ai ×2]
    AI1 --> GPU[optional GPU pool]
    A1 --> OBS[Logs/metrics/traces]
```

* Containerised (Docker), deployed to a managed Kubernetes or ECS environment inside an EU/Kosovo-compliant region.
* Zero-downtime rolling deploys; migrations run as a pre-deploy job and are backward-compatible for one release.
* Secrets from a managed secret store, mounted at runtime; no secrets in images or repo.
* RPO 15 min / RTO 1 h targets with PITR backups and quarterly restore drills.

## 7. Scale and boundaries

* Horizontal scale of the API is trivial (stateless), the database is the first bottleneck: partitioning of `audit_log` and `ledger_entry` by month, read replica for reporting.
* Heavy work (OCR, batch payroll, annual reports) is queue-driven and capped by worker concurrency, so a payroll run cannot starve interactive traffic.
* Extraction is the only path that needs elasticity — it is already isolated behind the AI service and can be moved to GPU/spot workers without touching the domain.
