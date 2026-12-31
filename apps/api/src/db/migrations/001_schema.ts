import { Migration } from './types';

/**
 * Core schema. Portable between PostgreSQL 15+ and embedded PostgreSQL (PGlite):
 * text + CHECK constraints instead of native enums, no extensions beyond core,
 * numeric for money, timestamptz everywhere.
 */
export const migration001: Migration = {
  id: '001_schema',
  sql: `
  ------------------------------------------------------------------ identity
  create table users (
    id uuid primary key default gen_random_uuid(),
    email text not null,
    password_hash text not null,
    full_name text not null,
    locale text not null default 'sq',
    phone text,
    mfa_secret text,
    mfa_enabled boolean not null default false,
    status text not null default 'ACTIVE' check (status in ('ACTIVE','SUSPENDED','DELETED')),
    failed_login_count integer not null default 0,
    locked_until timestamptz,
    last_login_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create unique index users_email_uq on users (lower(email));

  create table municipalities (
    id uuid primary key default gen_random_uuid(),
    code text not null unique,
    name_sq text not null,
    name_en text not null,
    region text,
    created_at timestamptz not null default now()
  );

  create table tenants (
    id uuid primary key default gen_random_uuid(),
    type text not null check (type in ('BUSINESS','PERSONAL','ACCOUNTING_FIRM','INSTITUTION')),
    legal_name text not null,
    display_name text,
    nui text,
    vat_number text,
    vat_registered boolean not null default false,
    fiscal_number text,
    municipality_id uuid references municipalities(id),
    industry text,
    small_taxpayer boolean not null default false,
    status text not null default 'ACTIVE' check (status in ('ACTIVE','SUSPENDED','CLOSED')),
    created_at timestamptz not null default now()
  );

  create table memberships (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users(id) on delete cascade,
    tenant_id uuid not null references tenants(id) on delete cascade,
    role text not null,
    status text not null default 'ACTIVE' check (status in ('ACTIVE','SUSPENDED','REVOKED')),
    created_at timestamptz not null default now()
  );
  create unique index memberships_user_tenant_uq on memberships (user_id, tenant_id);
  create index memberships_tenant_idx on memberships (tenant_id, status);

  create table sessions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users(id) on delete cascade,
    refresh_token_hash text not null,
    user_agent text,
    ip text,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    revoked_at timestamptz,
    replaced_by uuid
  );
  create index sessions_user_idx on sessions (user_id, revoked_at);

  create table invitations (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    email text not null,
    role text not null,
    token_hash text not null,
    invited_by uuid references users(id),
    expires_at timestamptz not null,
    accepted_at timestamptz,
    created_at timestamptz not null default now()
  );

  create table institutions (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null unique references tenants(id) on delete cascade,
    name text not null,
    kind text not null check (kind in ('TAX_ADMINISTRATION','MUNICIPALITY','OTHER_AUTHORISED')),
    municipality_id uuid references municipalities(id),
    created_at timestamptz not null default now()
  );

  -- Accountant firm engagement: the only path for a firm to reach a client tenant.
  create table engagements (
    id uuid primary key default gen_random_uuid(),
    firm_tenant_id uuid not null references tenants(id) on delete cascade,
    client_tenant_id uuid not null references tenants(id) on delete cascade,
    status text not null default 'ACTIVE' check (status in ('ACTIVE','SUSPENDED','ENDED')),
    scope jsonb not null default '{}'::jsonb,
    starts_at timestamptz not null default now(),
    ends_at timestamptz,
    created_by uuid references users(id),
    created_at timestamptz not null default now(),
    constraint engagements_no_self check (firm_tenant_id <> client_tenant_id)
  );
  create unique index engagements_pair_uq on engagements (firm_tenant_id, client_tenant_id);

  ------------------------------------------------------------- fiscal calendar
  create table fiscal_periods (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    year integer not null,
    month integer check (month between 1 and 12),
    status text not null default 'OPEN' check (status in ('OPEN','LOCKED','FILED')),
    created_at timestamptz not null default now()
  );
  create unique index fiscal_periods_uq on fiscal_periods (tenant_id, year, coalesce(month, 0));

  ------------------------------------------------------------------- documents
  create table documents (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    kind text not null default 'INVOICE' check (kind in ('INVOICE','RECEIPT','PROPERTY_BILL','PAYMENT_CONFIRMATION','CONTRACT','OTHER')),
    filename text not null,
    mime_type text not null,
    size_bytes integer not null default 0,
    sha256 text not null,
    storage_key text not null,
    status text not null default 'RECEIVED'
      check (status in ('RECEIVED','EXTRACTING','NEEDS_REVIEW','APPROVED','REJECTED','FAILED')),
    uploaded_by uuid references users(id),
    approved_by uuid references users(id),
    approved_at timestamptz,
    rejection_reason text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index documents_tenant_status_idx on documents (tenant_id, status, created_at desc);
  create index documents_sha_idx on documents (tenant_id, sha256);

  create table extractions (
    id uuid primary key default gen_random_uuid(),
    document_id uuid not null references documents(id) on delete cascade,
    model text not null,
    provider text not null,
    confidence numeric(5,4) not null default 0,
    payload jsonb not null,
    validations jsonb not null default '[]'::jsonb,
    warnings jsonb not null default '[]'::jsonb,
    raw_text text,
    duration_ms integer,
    created_at timestamptz not null default now()
  );
  create index extractions_document_idx on extractions (document_id, created_at desc);

  create table ledger_entries (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    document_id uuid references documents(id),
    fiscal_period_id uuid references fiscal_periods(id),
    direction text not null check (direction in ('INCOME','EXPENSE')),
    account_code text not null,
    account_label text,
    description text,
    counterparty text,
    counterparty_vat text,
    counterparty_normalized text,
    invoice_number text,
    net_amount numeric(18,2) not null,
    vat_amount numeric(18,2) not null default 0,
    vat_rate numeric(9,6) not null default 0,
    vat_category text not null default 'STANDARD' check (vat_category in ('STANDARD','REDUCED','ZERO','EXEMPT','OUT_OF_SCOPE')),
    deductible boolean not null default true,
    currency text not null default 'EUR',
    occurred_on date not null,
    source text not null default 'MANUAL' check (source in ('MANUAL','AI_EXTRACTION','IMPORT','PAYROLL','SYSTEM')),
    created_by uuid references users(id),
    created_at timestamptz not null default now()
  );
  create index ledger_tenant_period_idx on ledger_entries (tenant_id, occurred_on, direction);
  create index ledger_counterparty_idx on ledger_entries (tenant_id, counterparty_normalized);

  ----------------------------------------------------------------------- rules
  create table rule_packs (
    id uuid primary key default gen_random_uuid(),
    jurisdiction text not null,
    version text not null,
    title text not null,
    effective_from date not null,
    effective_to date,
    status text not null default 'DRAFT' check (status in ('DRAFT','ACTIVE','RETIRED')),
    verification text not null default 'DRAFT_UNVERIFIED'
      check (verification in ('DRAFT_UNVERIFIED','PENDING_REVIEW','LEGALLY_VERIFIED')),
    hash text not null,
    legal_refs jsonb not null default '[]'::jsonb,
    notes text,
    published_by uuid references users(id),
    created_at timestamptz not null default now()
  );
  create unique index rule_packs_version_uq on rule_packs (jurisdiction, version);
  create index rule_packs_effective_idx on rule_packs (jurisdiction, status, effective_from desc);

  create table tax_rules (
    id uuid primary key default gen_random_uuid(),
    rule_pack_id uuid not null references rule_packs(id) on delete cascade,
    code text not null,
    tax_type text not null check (tax_type in ('VAT','CIT','PIT','PAYROLL','PROPERTY','GENERAL')),
    kind text not null check (kind in ('RATE','BRACKET','THRESHOLD','DEDUCTION_CAP','CONTRIBUTION','DEADLINE','EXEMPTION','NON_DEDUCTIBLE','INTEREST')),
    params jsonb not null,
    legal_reference text not null,
    description text not null,
    verification text not null default 'PENDING_REVIEW'
      check (verification in ('DRAFT_UNVERIFIED','PENDING_REVIEW','LEGALLY_VERIFIED')),
    notes text
  );
  create unique index tax_rules_code_uq on tax_rules (rule_pack_id, code);

  create table tax_computations (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    tax_type text not null check (tax_type in ('VAT','CIT','PIT','PAYROLL','PROPERTY')),
    period_start date not null,
    period_end date not null,
    rule_pack_id uuid not null references rule_packs(id),
    rule_pack_hash text not null,
    inputs jsonb not null,
    result jsonb not null,
    steps jsonb not null default '[]'::jsonb,
    total_due numeric(18,2) not null default 0,
    status text not null default 'FINAL' check (status in ('DRAFT','FINAL','SUPERSEDED')),
    created_by uuid references users(id),
    created_at timestamptz not null default now()
  );
  create index tax_computations_tenant_idx on tax_computations (tenant_id, tax_type, period_start desc);

  create table declarations (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    tax_type text not null check (tax_type in ('VAT','CIT','PIT','PAYROLL','PROPERTY')),
    period_start date not null,
    period_end date not null,
    status text not null default 'DRAFT'
      check (status in ('DRAFT','IN_REVIEW','APPROVED','SUBMITTED','ACCEPTED','REJECTED','AMENDED')),
    rule_pack_id uuid references rule_packs(id),
    computation_id uuid references tax_computations(id),
    total_declared numeric(18,2) not null default 0,
    prepared_by uuid references users(id),
    approved_by uuid references users(id),
    submitted_at timestamptz,
    reference text,
    rejection_reason text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index declarations_tenant_idx on declarations (tenant_id, tax_type, period_start desc);

  ---------------------------------------------------------------- personal tax
  create table income_sources (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    category text not null check (category in ('EMPLOYMENT','SELF_EMPLOYMENT','RENT','PENSION','OTHER')),
    payer text not null,
    description text,
    year integer not null,
    gross_amount numeric(18,2) not null default 0,
    withheld_tax numeric(18,2) not null default 0,
    contributions_paid numeric(18,2) not null default 0,
    document_id uuid references documents(id),
    created_at timestamptz not null default now()
  );
  create index income_sources_tenant_idx on income_sources (tenant_id, year);

  create table deduction_claims (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    year integer not null,
    category text not null,
    amount numeric(18,2) not null,
    evidence_document_id uuid references documents(id),
    status text not null default 'PENDING' check (status in ('PENDING','ACCEPTED','REJECTED')),
    note text,
    created_at timestamptz not null default now()
  );

  ---------------------------------------------------------------- property tax
  create table municipality_rate_tables (
    id uuid primary key default gen_random_uuid(),
    municipality_id uuid not null references municipalities(id) on delete cascade,
    year integer not null,
    category text not null check (category in ('RESIDENTIAL','COMMERCIAL','AGRICULTURAL','CONSTRUCTION_LAND','OTHER')),
    zone text not null default 'A',
    rate numeric(9,6) not null,
    min_rate numeric(9,6) not null,
    max_rate numeric(9,6) not null,
    legal_reference text not null,
    source_document text,
    created_at timestamptz not null default now(),
    constraint rate_within_band check (rate >= min_rate and rate <= max_rate)
  );
  create unique index municipality_rate_uq on municipality_rate_tables (municipality_id, year, category, zone);

  create table properties (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    municipality_id uuid not null references municipalities(id),
    label text not null,
    cadastral_reference_text text,
    address text not null,
    category text not null check (category in ('RESIDENTIAL','COMMERCIAL','AGRICULTURAL','CONSTRUCTION_LAND','OTHER')),
    zone text not null default 'A',
    area_m2 numeric(12,2) not null,
    valuation_base numeric(18,2) not null,
    valuation_year integer not null,
    valuation_source text,
    ownership_share numeric(6,4) not null default 1,
    is_primary_residence boolean not null default false,
    status text not null default 'ACTIVE' check (status in ('ACTIVE','SOLD','TRANSFERRED','ARCHIVED')),
    created_at timestamptz not null default now()
  );
  create index properties_tenant_idx on properties (tenant_id, status);

  create table property_tax_bills (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    property_id uuid not null references properties(id) on delete cascade,
    municipality_id uuid not null references municipalities(id),
    year integer not null,
    installment integer not null default 1,
    assessed_amount numeric(18,2) not null,
    computed_amount numeric(18,2),
    variance numeric(18,2),
    due_date date not null,
    status text not null default 'OPEN' check (status in ('OPEN','PARTIAL','PAID','OVERDUE','DISPUTED','CANCELLED')),
    paid_amount numeric(18,2) not null default 0,
    document_id uuid references documents(id),
    notes text,
    created_at timestamptz not null default now()
  );
  create index property_bills_tenant_idx on property_tax_bills (tenant_id, year, status);

  ---------------------------------------------------------------------- payroll
  create table employees (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    full_name text not null,
    personal_id_hash text,
    personal_id_last4 text,
    position text,
    department text,
    start_date date not null,
    end_date date,
    bank_account_masked text,
    status text not null default 'ACTIVE' check (status in ('ACTIVE','TERMINATED','ON_LEAVE')),
    created_at timestamptz not null default now()
  );
  create index employees_tenant_idx on employees (tenant_id, status);

  create table employment_contracts (
    id uuid primary key default gen_random_uuid(),
    employee_id uuid not null references employees(id) on delete cascade,
    gross_salary numeric(18,2) not null,
    allowances numeric(18,2) not null default 0,
    contract_type text not null default 'INDEFINITE' check (contract_type in ('INDEFINITE','FIXED_TERM','PART_TIME','CONSULTANT')),
    weekly_hours integer not null default 40,
    effective_from date not null,
    effective_to date,
    created_at timestamptz not null default now()
  );
  create index contracts_employee_idx on employment_contracts (employee_id, effective_from desc);

  create table payroll_runs (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    year integer not null,
    month integer not null check (month between 1 and 12),
    status text not null default 'DRAFT' check (status in ('DRAFT','CALCULATED','APPROVED','POSTED')),
    totals jsonb not null default '{}'::jsonb,
    rule_pack_id uuid references rule_packs(id),
    created_by uuid references users(id),
    approved_by uuid references users(id),
    posted_at timestamptz,
    created_at timestamptz not null default now()
  );
  create unique index payroll_runs_period_uq on payroll_runs (tenant_id, year, month);

  create table payslips (
    id uuid primary key default gen_random_uuid(),
    payroll_run_id uuid not null references payroll_runs(id) on delete cascade,
    employee_id uuid not null references employees(id) on delete cascade,
    gross numeric(18,2) not null,
    employee_pension numeric(18,2) not null,
    taxable_base numeric(18,2) not null,
    income_tax numeric(18,2) not null,
    other_deductions numeric(18,2) not null default 0,
    net numeric(18,2) not null,
    employer_pension numeric(18,2) not null,
    explanation jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
  );
  create unique index payslips_run_employee_uq on payslips (payroll_run_id, employee_id);

  --------------------------------------------------------------------- payments
  create table obligations (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    tax_type text not null check (tax_type in ('VAT','CIT','PIT','PAYROLL','PROPERTY')),
    authority text not null,
    municipality_id uuid references municipalities(id),
    period_start date not null,
    period_end date not null,
    amount numeric(18,2) not null,
    paid_amount numeric(18,2) not null default 0,
    due_date date not null,
    status text not null default 'OPEN' check (status in ('OPEN','PARTIAL','SETTLED','OVERDUE','CANCELLED')),
    source_type text,
    source_id uuid,
    reference text,
    created_at timestamptz not null default now()
  );
  create index obligations_tenant_idx on obligations (tenant_id, status, due_date);
  create unique index obligations_source_uq on obligations (tenant_id, source_type, source_id);

  create table payment_instructions (
    id uuid primary key default gen_random_uuid(),
    obligation_id uuid not null references obligations(id) on delete cascade,
    tenant_id uuid not null references tenants(id) on delete cascade,
    amount numeric(18,2) not null,
    payee text not null,
    iban text,
    payment_code text not null,
    due_date date not null,
    status text not null default 'PENDING' check (status in ('PENDING','AUTHORISED','CANCELLED')),
    created_by uuid references users(id),
    authorised_by uuid references users(id),
    authorised_at timestamptz,
    created_at timestamptz not null default now()
  );

  create table payments (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    paid_on date not null,
    amount numeric(18,2) not null,
    method text not null default 'BANK_TRANSFER' check (method in ('BANK_TRANSFER','CARD','CASH','DIRECT_DEBIT')),
    provider text,
    provider_ref text,
    reference text,
    confirmation_document_id uuid references documents(id),
    status text not null default 'PENDING' check (status in ('PENDING','MATCHED','PARTIALLY_MATCHED','UNMATCHED','REVERSED')),
    authorised_by uuid references users(id),
    created_by uuid references users(id),
    created_at timestamptz not null default now()
  );
  create index payments_tenant_idx on payments (tenant_id, paid_on desc);

  create table payment_matches (
    id uuid primary key default gen_random_uuid(),
    payment_id uuid not null references payments(id) on delete cascade,
    obligation_id uuid not null references obligations(id) on delete cascade,
    allocated_amount numeric(18,2) not null,
    match_type text not null default 'AUTO' check (match_type in ('AUTO','MANUAL')),
    confidence numeric(5,4),
    matched_by uuid references users(id),
    created_at timestamptz not null default now()
  );
  create index payment_matches_obligation_idx on payment_matches (obligation_id);

  ------------------------------------------------------------------------- risk
  create table risk_signals (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    code text not null,
    category text not null check (category in ('INVOICE','VAT','MARGIN','PAYROLL','TIMING','BEHAVIOUR','SECURITY','PROPERTY')),
    severity text not null default 'LOW' check (severity in ('INFO','LOW','MEDIUM','HIGH')),
    score integer not null default 0 check (score between 0 and 100),
    title text not null,
    explanation text not null,
    evidence jsonb not null default '{}'::jsonb,
    subject_type text,
    subject_id uuid,
    status text not null default 'OPEN' check (status in ('OPEN','ACKNOWLEDGED','DISMISSED','RESOLVED')),
    resolution_note text,
    detected_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );
  create index risk_signals_tenant_idx on risk_signals (tenant_id, status, severity);

  create table risk_alerts (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    signal_ids uuid[] not null default '{}',
    aggregate_score integer not null default 0,
    band text not null default 'LOW' check (band in ('INFO','LOW','MEDIUM','HIGH')),
    summary text not null,
    status text not null default 'OPEN' check (status in ('OPEN','ACKNOWLEDGED','DISMISSED','RESOLVED')),
    created_at timestamptz not null default now()
  );

  -------------------------------------------------------------------- assistant
  create table assistant_conversations (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    user_id uuid not null references users(id) on delete cascade,
    title text not null default 'New conversation',
    created_at timestamptz not null default now()
  );

  create table assistant_messages (
    id uuid primary key default gen_random_uuid(),
    conversation_id uuid not null references assistant_conversations(id) on delete cascade,
    role text not null check (role in ('user','assistant','system')),
    content text not null,
    tool_calls jsonb not null default '[]'::jsonb,
    citations jsonb not null default '[]'::jsonb,
    confidence numeric(5,4),
    created_at timestamptz not null default now()
  );
  create index assistant_messages_conv_idx on assistant_messages (conversation_id, created_at);

  -------------------------------------------------------------------- institution
  create table data_sharing_grants (
    id uuid primary key default gen_random_uuid(),
    institution_id uuid not null references institutions(id) on delete cascade,
    tenant_id uuid not null references tenants(id) on delete cascade,
    purpose text not null,
    legal_basis text not null,
    scope jsonb not null default '{}'::jsonb,
    granted_by uuid references users(id),
    starts_at timestamptz not null default now(),
    expires_at timestamptz not null,
    revoked_at timestamptz,
    created_at timestamptz not null default now()
  );
  create index grants_lookup_idx on data_sharing_grants (institution_id, tenant_id, revoked_at);

  create table cases (
    id uuid primary key default gen_random_uuid(),
    institution_id uuid not null references institutions(id) on delete cascade,
    tenant_id uuid references tenants(id),
    grant_id uuid references data_sharing_grants(id),
    subject text not null,
    category text not null default 'GENERAL',
    status text not null default 'OPEN' check (status in ('OPEN','IN_PROGRESS','WAITING','RESOLVED','CLOSED')),
    priority text not null default 'NORMAL' check (priority in ('LOW','NORMAL','HIGH','URGENT')),
    assigned_to uuid references users(id),
    opened_at timestamptz not null default now(),
    closed_at timestamptz
  );
  create index cases_institution_idx on cases (institution_id, status);

  create table case_notes (
    id uuid primary key default gen_random_uuid(),
    case_id uuid not null references cases(id) on delete cascade,
    author_id uuid references users(id),
    body text not null,
    visibility text not null default 'INTERNAL' check (visibility in ('INTERNAL','SHARED')),
    created_at timestamptz not null default now()
  );

  ------------------------------------------------------------------- platform
  create table audit_log (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid,
    actor_id uuid,
    actor_kind text not null default 'USER' check (actor_kind in ('USER','SYSTEM','INTEGRATION','INSTITUTION')),
    actor_email text,
    action text not null,
    entity_type text,
    entity_id uuid,
    before jsonb,
    after jsonb,
    ip text,
    user_agent text,
    request_id text,
    outcome text not null default 'SUCCESS' check (outcome in ('SUCCESS','FAILURE','DENIED')),
    prev_hash text,
    hash text,
    created_at timestamptz not null default now()
  );
  create index audit_tenant_idx on audit_log (tenant_id, created_at desc);
  create index audit_entity_idx on audit_log (entity_type, entity_id);

  create table notifications (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    user_id uuid references users(id) on delete cascade,
    kind text not null default 'INFO' check (kind in ('INFO','DEADLINE','RISK','PAYMENT','SYSTEM')),
    title text not null,
    body text not null,
    link text,
    read_at timestamptz,
    created_at timestamptz not null default now()
  );
  create index notifications_tenant_idx on notifications (tenant_id, read_at, created_at desc);

  create table jobs (
    id uuid primary key default gen_random_uuid(),
    queue text not null,
    payload jsonb not null default '{}'::jsonb,
    status text not null default 'QUEUED' check (status in ('QUEUED','RUNNING','DONE','FAILED','DEAD')),
    attempts integer not null default 0,
    last_error text,
    run_at timestamptz not null default now(),
    created_at timestamptz not null default now()
  );
  create index jobs_queue_idx on jobs (queue, status, run_at);

  create table feature_flags (
    key text primary key,
    enabled boolean not null default false,
    description text,
    updated_at timestamptz not null default now()
  );

  create table settings (
    tenant_id uuid not null references tenants(id) on delete cascade,
    key text not null,
    value jsonb not null,
    updated_at timestamptz not null default now(),
    primary key (tenant_id, key)
  );

  create table idempotency_keys (
    key text not null,
    tenant_id uuid not null,
    endpoint text not null,
    response_hash text,
    created_at timestamptz not null default now(),
    primary key (key, tenant_id, endpoint)
  );
  `,
};
