# 03 — Database Schema and Relationships

PostgreSQL 15+. The development build runs the identical schema on embedded PostgreSQL (PGlite) so there is one dialect, one migration set, and no ORM drift.

## 1. Conventions

* UUID v4 primary keys (`gen_random_uuid()`), no natural keys.
* Every tenant-owned table carries `tenant_id uuid not null` and is indexed with it first.
* Money is `numeric(18,2)` — never floating point. Rates are `numeric(9,6)`.
* Timestamps are `timestamptz`; all persisted times are UTC.
* Append-only tables (`audit_log`, `ledger_entry` post-approval, `tax_computation`) are protected by `REVOKE UPDATE/DELETE` in production plus a guard trigger.
* Row-level security is enabled in production for every tenant-scoped table with
  `USING (tenant_id = current_setting('app.tenant_id')::uuid)`; the API sets `app.tenant_id` per transaction.
* Soft delete only where a legal retention rule requires it (`deleted_at`), otherwise hard delete on erasure requests — never both semantics in one table.

## 2. Entity-relationship overview

```mermaid
erDiagram
    USERS ||--o{ MEMBERSHIPS : holds
    TENANTS ||--o{ MEMBERSHIPS : has
    TENANTS ||--o{ BUSINESS_PROFILES : owns
    TENANTS ||--o{ PERSONAL_PROFILES : owns
    USERS ||--o{ SESSIONS : opens

    TENANTS ||--o{ DOCUMENTS : uploads
    DOCUMENTS ||--o| EXTRACTIONS : yields
    DOCUMENTS ||--o| LEDGER_ENTRIES : posts
    LEDGER_ENTRIES }o--|| FISCAL_PERIODS : falls_in

    TENANTS ||--o{ TAX_COMPUTATIONS : produces
    TAX_COMPUTATIONS }o--|| RULE_PACKS : uses
    TENANTS ||--o{ DECLARATIONS : files
    DECLARATIONS }o--o{ OBLIGATIONS : generates

    TENANTS ||--o{ PROPERTIES : owns
    PROPERTIES ||--o{ PROPERTY_TAX_BILLS : billed
    MUNICIPALITIES ||--o{ MUNICIPALITY_RATE_TABLES : sets
    MUNICIPALITY_RATE_TABLES ||--o{ PROPERTY_TAX_BILLS : prices

    TENANTS ||--o{ EMPLOYEES : employs
    TENANTS ||--o{ PAYROLL_RUNS : runs
    PAYROLL_RUNS ||--o{ PAYSLIPS : contains
    EMPLOYEES ||--o{ PAYSLIPS : receives

    TENANTS ||--o{ PAYMENTS : makes
    OBLIGATIONS ||--o{ PAYMENT_MATCHES : settled_by
    PAYMENTS ||--o{ PAYMENT_MATCHES : settles

    TENANTS ||--o{ RISK_SIGNALS : triggers
    RISK_SIGNALS }o--o{ RISK_ALERTS : aggregates
    INSTITUTIONS ||--o{ DATA_SHARING_GRANTS : issues
    DATA_SHARING_GRANTS ||--o{ CASES : scopes
    AUDIT_LOG }o--|| TENANTS : records
```

## 3. Tables

### 3.1 Identity and tenancy

| Table | Key columns | Notes |
| --- | --- | --- |
| `users` | `id`, `email` (citext unique), `password_hash`, `full_name`, `locale`, `mfa_secret`, `mfa_enabled`, `status`, `failed_login_count`, `locked_until` | One identity per human |
| `tenants` | `id`, `type` (`BUSINESS`/`PERSONAL`/`ACCOUNTING_FIRM`/`INSTITUTION`), `legal_name`, `nui` (Kosovo business number), `vat_registered`, `fiscal_number`, `municipality_id`, `status` | The isolation boundary |
| `memberships` | `id`, `user_id`, `tenant_id`, `role`, `status`, unique(`user_id`,`tenant_id`) | Role is per tenant, never global |
| `sessions` | `id`, `user_id`, `refresh_token_hash`, `user_agent`, `ip`, `expires_at`, `revoked_at` | Refresh rotation & revocation |
| `invitations` | `id`, `tenant_id`, `email`, `role`, `token_hash`, `expires_at`, `accepted_at` | Team onboarding |
| `institutions` | `id`, `name`, `kind` (`TAX_ADMINISTRATION`/`MUNICIPALITY`/`OTHER_AUTHORISED`), `municipality_id` | Institutional principals |

### 3.2 Documents and ledger

| Table | Key columns | Notes |
| --- | --- | --- |
| `documents` | `id`, `tenant_id`, `kind`, `filename`, `mime_type`, `size_bytes`, `sha256`, `storage_key`, `status`, `uploaded_by`, `approved_by`, `approved_at` | `status`: `RECEIVED → EXTRACTING → NEEDS_REVIEW → APPROVED / REJECTED / FAILED` |
| `extractions` | `id`, `document_id`, `model`, `provider`, `confidence`, `payload jsonb`, `validations jsonb`, `warnings jsonb`, `raw_text`, `duration_ms` | Versioned proposals, never overwritten |
| `ledger_entries` | `id`, `tenant_id`, `document_id`, `fiscal_period_id`, `direction` (`INCOME`/`EXPENSE`), `account_code`, `counterparty`, `net_amount`, `vat_amount`, `vat_rate`, `vat_category`, `currency`, `occurred_on`, `deductible`, `source` | Immutable after approval |
| `fiscal_periods` | `id`, `tenant_id`, `year`, `month`, `status` (`OPEN`/`LOCKED`/`FILED`) | Locking prevents retroactive edits |

### 3.3 Rules and computation

| Table | Key columns | Notes |
| --- | --- | --- |
| `rule_packs` | `id`, `jurisdiction` (`XK`), `version`, `effective_from`, `effective_to`, `status` (`DRAFT`/`ACTIVE`/`RETIRED`), `verification` (`DRAFT_UNVERIFIED`/`LEGALLY_VERIFIED`), `hash`, `legal_refs jsonb`, `published_by` | Immutable once `ACTIVE` |
| `tax_rules` | `id`, `rule_pack_id`, `code`, `tax_type`, `kind`, `params jsonb`, `legal_reference`, `description`, `notes` | `kind`: `RATE`/`BRACKET`/`THRESHOLD`/`DEDUCTION_CAP`/`DEADLINE`/`CONTRIBUTION`/`EXEMPTION` |
| `tax_computations` | `id`, `tenant_id`, `tax_type`, `period_start`, `period_end`, `rule_pack_id`, `rule_pack_hash`, `inputs jsonb`, `result jsonb`, `steps jsonb`, `total_due`, `status`, `created_by` | Reproducible forever |
| `declarations` | `id`, `tenant_id`, `tax_type`, `period_start`, `period_end`, `status`, `rule_pack_id`, `computation_id`, `total_declared`, `prepared_by`, `approved_by`, `submitted_at`, `reference` | Human approval mandatory before `SUBMITTED` |

### 3.4 Property tax

| Table | Key columns | Notes |
| --- | --- | --- |
| `municipalities` | `id`, `code`, `name_sq`, `name_en` | Reference data |
| `municipality_rate_tables` | `id`, `municipality_id`, `year`, `category`, `zone`, `rate`, `min_rate`, `max_rate`, `legal_reference`, `source_document` | Municipal rate within statutory bands |
| `properties` | `id`, `tenant_id`, `municipality_id`, `cadastral_reference_text`, `address`, `category`, `zone`, `area_m2`, `valuation_base`, `valuation_year`, `valuation_source`, `ownership_share`, `status` | `cadastral_reference_text` is an opaque *string copied from an official document*; the platform performs no cadastral processing |
| `property_tax_bills` | `id`, `tenant_id`, `property_id`, `municipality_id`, `year`, `installment`, `assessed_amount`, `computed_amount`, `variance`, `due_date`, `status`, `document_id` | `variance ≠ 0` ⇒ inconsistency signal |

### 3.5 Payroll

| Table | Key columns | Notes |
| --- | --- | --- |
| `employees` | `id`, `tenant_id`, `full_name`, `personal_id_hash`, `position`, `start_date`, `end_date`, `bank_account_masked`, `status` | Personal ID stored hashed + last 4 |
| `employment_contracts` | `id`, `employee_id`, `gross_salary`, `allowances`, `contract_type`, `weekly_hours`, `effective_from`, `effective_to` | Versioned, not overwritten |
| `payroll_runs` | `id`, `tenant_id`, `year`, `month`, `status`, `totals jsonb`, `rule_pack_id`, `approved_by`, `posted_at` | |
| `payslips` | `id`, `payroll_run_id`, `employee_id`, `gross`, `employee_contributions`, `income_tax`, `deductions`, `net`, `employer_contributions`, `explanation jsonb` | Explanation mirrors engine steps |

### 3.6 Payments

| Table | Key columns | Notes |
| --- | --- | --- |
| `obligations` | `id`, `tenant_id`, `tax_type`, `authority`, `period`, `amount`, `paid_amount`, `due_date`, `status` (`OPEN`/`PARTIAL`/`SETTLED`/`OVERDUE`/`CANCELLED`), `source_type`, `source_id`, `reference` | The canonical "what is due" record |
| `payment_instructions` | `id`, `obligation_id`, `amount`, `payee`, `payment_code`, `due_date`, `status`, `created_by` | Human must authorise |
| `payments` | `id`, `tenant_id`, `paid_on`, `amount`, `method`, `provider`, `provider_ref`, `confirmation_document_id`, `status`, `authorised_by` | Money movement evidence |
| `payment_matches` | `id`, `payment_id`, `obligation_id`, `allocated_amount`, `match_type` (`AUTO`/`MANUAL`), `confidence`, `matched_by` | Many-to-many settlement |

### 3.7 Risk, assistant, institution

| Table | Key columns | Notes |
| --- | --- | --- |
| `risk_signals` | `id`, `tenant_id`, `code`, `category`, `severity`, `score`, `title`, `explanation`, `evidence jsonb`, `detected_at`, `status` (`OPEN`/`ACKNOWLEDGED`/`DISMISSED`/`RESOLVED`), `subject_type`, `subject_id` | Descriptive, never accusatory |
| `risk_alerts` | `id`, `tenant_id`, `signal_ids`, `aggregate_score`, `band`, `summary`, `status` | Grouped view for humans |
| `assistant_conversations` | `id`, `tenant_id`, `user_id`, `title`, `created_at` | |
| `assistant_messages` | `id`, `conversation_id`, `role`, `content`, `tool_calls jsonb`, `citations jsonb`, `confidence` | Full traceability of answers |
| `data_sharing_grants` | `id`, `institution_id`, `tenant_id`, `purpose`, `legal_basis`, `scope jsonb`, `granted_by`, `starts_at`, `expires_at`, `revoked_at` | The only path to institutional visibility |
| `cases` | `id`, `institution_id`, `tenant_id`, `grant_id`, `subject`, `category`, `status`, `priority`, `assigned_to`, `opened_at`, `closed_at` | |
| `case_notes` | `id`, `case_id`, `author_id`, `body`, `visibility` | |

### 3.8 Platform

| Table | Key columns | Notes |
| --- | --- | --- |
| `audit_log` | `id`, `tenant_id`, `actor_id`, `actor_kind`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `ip`, `user_agent`, `request_id`, `created_at` | Append-only, monthly partitions, 10-year retention |
| `notifications` | `id`, `tenant_id`, `user_id`, `kind`, `title`, `body`, `link`, `read_at`, `created_at` | |
| `jobs` | `id`, `queue`, `payload`, `status`, `attempts`, `last_error`, `run_at` | Durable queue when Redis is absent |
| `feature_flags` | `key`, `enabled`, `description`, `rollout` | |
| `settings` | `tenant_id`, `key`, `value jsonb` | Per-tenant configuration |
| `schema_migrations` | `version`, `checksum`, `applied_at` | Migration guard |

## 4. Indexing and performance

* `documents(tenant_id, status, created_at desc)` — review queue.
* `ledger_entries(tenant_id, fiscal_period_id, direction)` and `(tenant_id, supplier_normalized)` — VAT period aggregation and dedup.
* `obligations(tenant_id, status, due_date)` — reminders and ageing.
* `audit_log(tenant_id, created_at desc)`, `audit_log(entity_type, entity_id)`; BRIN on `created_at` for partitions.
* Unique partial indexes enforce business invariants: one payslip per (run, employee), one active rule pack per jurisdiction/date, one membership per (user, tenant).
* Reporting reads from materialised views refreshed by the queue, not from OLTP tables.

## 5. Retention and erasure

| Data | Retention | Basis |
| --- | --- | --- |
| Documents and ledger | 10 years after the fiscal year closes | Tax record-keeping obligation |
| Audit log | 10 years, immutable | Accountability |
| Assistant transcripts | 24 months, then pseudonymised | Data minimisation |
| Session and device data | 90 days | Security |
| Risk signals | 5 years, then aggregated | Proportionality |
| Erasure requests | Identity fields erased, financial records retained with pseudonymised subject, legal basis recorded | Right to erasure vs. legal retention |

Erasure *within a live tenant* is a workflow, not a delete: the platform records
which fields were erased, why retention overrides applied, and produces an audit
artifact for the supervisory authority.

### Deleting a whole organisation

A platform administrator can delete a corporate completely — for an organisation
that was registered in error, a trial that ended, or a customer who left before
filing anything. That is a real `DELETE`, because a "deleted" flag is not what the
request means and would keep the data readable behind a filter.

* Almost every table carries `tenant_id … on delete cascade`, so one
  `delete from tenants where id = $1` removes the organisation and its data.
* Two tables do not cascade and are cleared explicitly: `cases` (an institution's
  case that references the corporate) and `idempotency_keys` (keyed by tenant, no
  foreign key).
* `tax_computations` is append-only (`002_integrity`). The erasure runs through
  `taxflow_purge_tenant(uuid)` (`004_tenant_purge`), which raises the
  transaction-local flag `taxflow.purge_tenant` for its own statement. The guard
  is unchanged for every other caller: a plain `delete from tax_computations`
  still fails, which is asserted in the test suite.
* `audit_log` is never erased. The `organisation.deleted` row keeps the former
  tenant id, the organisation's name, the removed counts and the acting
  administrator, so the activity feed can still name what is gone.
* Accounts that lose their last organisation are set to `status = 'DELETED'` and
  their sessions are deleted. The user row stays so audit rows keep pointing at a
  real person; registering the same email again revives it with a new password.
* Stored documents are removed from the storage directory after the transaction
  commits (`StorageService.purgeTenant`). If that step fails the files are already
  unreachable, and the API reports the failure instead of claiming success.
