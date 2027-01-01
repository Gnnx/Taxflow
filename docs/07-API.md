# 07 — API Architecture

## 1. Conventions

* Base path `/v1`, JSON only, UTF-8.
* Auth: `Authorization: Bearer <access token>` from the BFF; tokens are 15-minute JWTs carrying `sub`, `tenant`, `role`, `perms` (hashed into a compact claim), `sid`.
* Tenant context is **server-derived** from `tenant` claim + membership check; a `X-Tenant-Id` header is accepted only for multi-tenant users (accountants) and is validated against memberships.
* Errors follow RFC 7807 with a stable machine code:

```json
{ "type": "https://taxflow.ai/errors/validation",
  "title": "Validation failed", "status": 422, "code": "TAX_INPUT_INVALID",
  "detail": "Purchase line 3 has a VAT amount inconsistent with its rate",
  "requestId": "01HX..." }
```

* Lists: `?limit=&cursor=` with opaque cursors; responses `{ items, nextCursor }`.
* Money is serialised as a string (`"1240.00"`) to avoid float drift at the edge.
* All mutating endpoints accept `Idempotency-Key`; money-adjacent ones require it.
* Rate limits: auth 10/min/IP, assistant 30/min/user, extraction 60/hour/tenant.
* Pagination and filtering are allow-listed per collection; unknown filters are rejected, not silently ignored.

Locale travels with the request: every call may send `x-locale: sq|en`. The API uses it for text it generates itself (assistant answers and notices, risk signal wording, notification titles and bodies, report catalogue, tax derivation labels) and falls back to the account's stored locale. Nothing user-facing is served in a language other than the one the request asked for.

## 2. Endpoint reference

### Auth
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/v1/auth/register` | Creates user + personal or business tenant |
| POST | `/v1/auth/login` | Password (+ `totp` when MFA enabled) |
| POST | `/v1/auth/refresh` | Rotating refresh, reuse detection |
| POST | `/v1/auth/logout` | Revokes session family |
| POST | `/v1/auth/password` | Change your own password (`currentPassword`, `newPassword`); clears the first-sign-in flag and revokes the other sessions |
| POST | `/v1/auth/mfa/enrol` · `/verify` | TOTP enrolment |
| GET | `/v1/auth/me` | Principal, memberships, resolved permissions |

### Documents
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/v1/documents` | Multipart upload; returns `202` + id |
| GET | `/v1/documents` | Filter `status`, `kind`, `from`, `to` |
| GET | `/v1/documents/:id` | Metadata + latest extraction + validations |
| GET | `/v1/documents/:id/file` | 302 to 5-minute signed URL |
| POST | `/v1/documents/:id/review` | Corrections from a human |
| POST | `/v1/documents/:id/approve` | Creates ledger entry; requires `document:approve` |
| POST | `/v1/documents/:id/reject` | Reason required |
| POST | `/v1/documents/:id/reextract` | Re-runs extraction |
| DELETE | `/v1/documents/:id` | Delete a document uploaded by mistake (`document:delete`); approved ones need `{acknowledgeApproved:true}` and take their ledger entry with them |
| GET | `/v1/documents/duplicates` | Possible duplicates with evidence |

### Tax
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/v1/tax/compute` | `{taxType, periodStart, periodEnd}` → computation snapshot |
| GET | `/v1/tax/computations` | History, immutable |
| GET | `/v1/tax/computations/:id` | Full derivation + rule citations |
| GET | `/v1/tax/position` | Dashboard aggregate across tax types |
| GET | `/v1/tax/deadlines` | Upcoming deadlines with rule references |
| GET | `/v1/rules/packs` | Active + historical packs |
| GET | `/v1/rules/packs/:id` | Rules with verification status |

### Declarations
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/v1/declarations` | Prepare from computation |
| GET | `/v1/declarations` · `/:id` | |
| POST | `/v1/declarations/:id/approve` | SoD enforced |
| POST | `/v1/declarations/:id/submit` | Requires approved + verified pack; records external reference |
| POST | `/v1/declarations/:id/amend` | Produces a new version, keeps the original |

### Property tax
| Method | Path | Notes |
| --- | --- | --- |
| GET/POST | `/v1/properties` · `/:id` | Manage properties (no cadastral data) |
| POST | `/v1/properties/:id/bills/import` | Upload official bill → extraction + variance check |
| GET | `/v1/properties/bills` | Bills, variance, status |
| POST | `/v1/properties/:id/recompute` | Engine recalculation + comparison |
| GET | `/v1/properties/summary` | Annual summary, balances |
| GET | `/v1/municipalities/:id/rates` | Published municipal rate table |

### Payroll
| Method | Path | Notes |
| --- | --- | --- |
| GET/POST | `/v1/employees` · `/:id` | |
| POST | `/v1/payroll/runs` | Create for period |
| POST | `/v1/payroll/runs/:id/calculate` | Engine run, writes payslips in `DRAFT` |
| POST | `/v1/payroll/runs/:id/approve` | SoD enforced |
| POST | `/v1/payroll/runs/:id/post` | Immutable; creates obligations |
| GET | `/v1/payroll/runs/:id/payslips` | |
| GET | `/v1/payroll/payslips/:id` | Employee-facing view |

### Payments
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/obligations` | Status, due dates, ageing |
| POST | `/v1/obligations/:id/instruction` | Creates payment instruction (no money moves) |
| POST | `/v1/payments/authorise` | Explicit human authorisation |
| POST | `/v1/payments/:id/confirm` | Record bank/provider confirmation |
| POST | `/v1/payments/:id/confirmation-document` | Upload proof → extraction → match |
| GET | `/v1/payments` · `/v1/payments/receipts/:id` | |

### Payment plan (compliance)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/compliance/plan` | Ordered payment plan + internal health indicator for the caller's organisation: `totalOutstanding`, `totalOverdue`, `overdue`/`dueSoon`/`later`, `steps[{order, code, title, detail, amount, dueDate}]`, `health{score, scale, band, reasons[], openSignals, highSeveritySignals, documentsAwaitingReview, unfiledPeriods[]}` |

Step codes, in the order they are emitted when they apply: `PAY_OVERDUE`, `PAY_DUE_SOON`, `FILE_DECLARATIONS`, `APPROVE_DOCUMENTS`, `CLEAR_SIGNALS`, or `ALL_CLEAR` when nothing is open. Figures come from the organisation's own obligations, documents, declarations and risk signals; the plan never estimates a figure and never moves money. `health.scale` is the denominator of the indicator (100) and `health.band` is `GOOD` ≥ 85, `WATCH` ≥ 60, `AT_RISK` below.

The internal indicator belongs to TAXFLOW AI — it is not a Tax Administration score, not a credit rating, and is never transmitted anywhere. The response text follows the request locale.

### Risk
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/risk/signals` | Filter by category, severity, status |
| POST | `/v1/risk/signals/:id/acknowledge` · `/dismiss` | Reason required |
| POST | `/v1/risk/scan` | Trigger detection pass |
| GET | `/v1/risk/summary` | Score, band, top drivers. Signal `title`/`explanation` are returned in the request locale |

### Assistant
| Method | Path | Notes |
| --- | --- | --- |
| POST | `/v1/assistant/messages` | `{conversationId?, message}` → grounded answer + tool trace; the `PAYMENT_PLAN` intent answers "what do I pay, in what order" from `/v1/compliance/plan` |
| GET | `/v1/assistant/conversations` · `/:id` | |

### Reporting
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/reports/catalog` | Available report definitions, titled in the request locale |
| POST | `/v1/reports/:code/generate` | Period + format |
| GET | `/v1/reports/:id` | Status + download link |
| GET | `/v1/reports/dashboard` | KPI bundle for the main dashboard |

### Institution
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/institution/overview` | Aggregate-only statistics |
| GET | `/v1/institution/collections` | By tax type, municipality, month |
| GET | `/v1/institution/declarations` | Filing rates |
| GET | `/v1/institution/cases` · POST `/:id/notes` | Case management |
| GET | `/v1/institution/grants` · POST · `/:id/revoke` | Data-sharing grants |
| POST | `/v1/institution/taxpayers/:tenantId/access` | Audited drill-down inside a grant |
| GET | `/v1/institution/audit` | Administrative audit log |

### Platform administration (`platform:admin` only)
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/platform/overview` | Organisations, users, documents, outstanding tax |
| GET | `/v1/platform/activity` | `organisation.*` entries from the audit chain |
| GET | `/v1/platform/tenants` | List with owner, member and document counts (`query`, `status`, `type`) |
| POST | `/v1/platform/tenants` | Register a corporate, its owner and defaults in one transaction |
| PATCH | `/v1/platform/tenants/:id` | Status (`ACTIVE`/`SUSPENDED`/`CLOSED`), display name, NUI, VAT flag, industry |
| GET | `/v1/platform/tenants/:id/deletion-preview` | What a deletion would remove, and which accounts it would disable |
| DELETE | `/v1/platform/tenants/:id` | Erase the organisation; body `{confirm, reason?}` where `confirm` must equal the legal name |

`DELETE` removes the tenant and everything cascading from it — memberships,
documents and their stored files, extractions, ledger, tax computations (the
append-only guard is lifted only inside `taxflow_purge_tenant()`), declarations,
payroll, property, obligations, payments, risk signals, grants, notifications and
settings — plus the two tables that do not cascade (institution cases, replay
cache). Accounts that lose their last organisation are disabled (`status` becomes
`DELETED`, sessions revoked) rather than deleted; the audit entry
`organisation.deleted` survives the deletion. Institution tenants
(`type = 'INSTITUTION'`) return 404 and can never be erased here.

### Notifications & admin
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/v1/notifications` · POST `/:id/read` | |
| GET | `/v1/audit` | Tenant audit trail |
| GET | `/v1/audit/verify` | Verifies the append-only hash chain and returns `{valid, checked, recomputed, brokenAt?}` |
| GET/PATCH | `/v1/tenant/settings` | |
| GET/POST | `/v1/tenant/members` · `/invitations` | |
| GET | `/v1/health` | Liveness, dependency status |

## 3. Events (internal domain bus)

`document.received`, `document.extracted`, `document.approved`, `ledger.posted`, `computation.created`, `declaration.prepared|approved|submitted`, `payroll.calculated|posted`, `obligation.created|overdue`, `payment.matched`, `risk.signal.raised`, `rulepack.published`.

### Audit chain

Every audited action appends a row whose `hash` is `sha256(prev_hash || '|' || body)`, where
`body` is the canonical JSON payload that is stored alongside it. Writes take a Postgres
advisory lock, so concurrent requests extend the chain instead of forking it, and the chain
is ordered by a monotonic `seq` column rather than by timestamp (microsecond ties used to
fork it). `GET /v1/audit/verify` walks the whole chain but only reports breaks that belong to
the caller's tenant — another tenant's rows never look like tampering, and never leak.

Consumers: notifications, risk scan, reporting read-model refresh, audit enrichment. Delivery is at-least-once with idempotent handlers keyed by `(event_id, handler)`.

## 4. AI service contract (internal, mTLS)

```http
POST /v1/extract/invoice      → { fields, confidence, evidence[], validations[], model }
POST /v1/assistant/answer     → { answer, citations[], toolTrace[], groundingOk, model }
POST /v1/risk/score           → { score, band, drivers[] }
POST /v1/classify/expense     → { accountCode, vatCategory, confidence, alternatives[] }
```

The core API treats every response as untrusted input: schema-validated, bounded, and gated by `feature_flags`. Timeouts are 8 s with one retry; a circuit breaker opens after 5 consecutive failures and falls back to the deterministic local path.

## 5. Versioning and compatibility

* `/v1` is additive-only. Removing or renaming a field requires `/v2` and a 6-month overlap.
* Deprecations emit `Deprecation` and `Sunset` headers and are announced in the changelog.
* Webhooks (institutional integrations) are signed with HMAC-SHA256 and replayed within a 5-minute window.
