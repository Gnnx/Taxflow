# 04 — Roles and Permission Structure

Two-layer authorisation: **RBAC** decides *what verbs* a principal may perform; **ABAC** decides *on which rows*. Both are evaluated server-side on every request; the UI only ever hides what the API would refuse.

## 1. Tenants, memberships, principals

A `membership` binds a `user` to a `tenant` with a single `role`. A user may hold memberships in several tenants (an accountant belongs to their firm *and* to each client). A principal is therefore `(user_id, tenant_id, role)` — never a global role.

Tenant types: `BUSINESS`, `PERSONAL`, `ACCOUNTING_FIRM`, `INSTITUTION`.

## 2. Roles

| Role | Home tenant type | Scope |
| --- | --- | --- |
| `CITIZEN` | PERSONAL | Own personal tax, own properties, own obligations |
| `BUSINESS_OWNER` | BUSINESS | Full access to own business tenant |
| `BUSINESS_ADMIN` | BUSINESS | Business settings, users, integrations (no declaration approval) |
| `ACCOUNTANT` | ACCOUNTING_FIRM | Client tenants where granted: documents, ledger, declarations (prepare) |
| `ACCOUNTANT_SENIOR` | ACCOUNTING_FIRM | As accountant + approve declarations on behalf of client |
| `PAYROLL_OFFICER` | BUSINESS | Payroll runs, employees, payslips |
| `PAYROLL_APPROVER` | BUSINESS | Approve/post payroll runs |
| `VIEWER` | BUSINESS | Read-only dashboards and reports |
| `MUNICIPAL_OFFICER` | INSTITUTION | Aggregate municipal reporting + cases within grant |
| `MUNICIPAL_SUPERVISOR` | INSTITUTION | As officer + issue/revoke grants, see taxpayer drill-down |
| `TAX_ADMIN_OFFICER` | INSTITUTION | Aggregate tax collection oversight within grant |
| `AUDITOR` | INSTITUTION | Read-only oversight + audit log access |
| `PLATFORM_ADMIN` | — | Platform operations, rule-pack publication, break-glass (audited) |

Separation of duties is structural: the role that *prepares* a declaration cannot be the role that *approves* it, and neither can authorise a payment.

## 2a. The platform administrator, in the app

`PLATFORM_ADMIN` holds `platform:admin`, and every route in
`apps/api/src/platform/*` is guarded by it (`@Require('platform:admin')`), so the
permission is real on the server — the `/admin` page is only a screen in front of
it. A request from any other role answers `403 FORBIDDEN`.

| Method | Route | What it does |
| --- | --- | --- |
| `GET` | `/v1/platform/overview` | counts of organisations (total/active/suspended/new), users, documents, outstanding and overdue tax |
| `GET` | `/v1/platform/tenants?query=&status=&type=` | organisation list with owner, members, documents and outstanding |
| `GET` | `/v1/platform/tenants/:id` | one organisation and its members (role, status, last sign-in, MFA) |
| `POST` | `/v1/platform/tenants` | create an organisation **and** its owner account |
| `PATCH` | `/v1/platform/tenants/:id` | `status`, `display_name`, `industry`, `nui`, `vat_registered` |
| `GET` | `/v1/platform/activity` | the `organisation.*` entries of the audit chain |

**Creating a corporate.** `legalName` (2–160 chars), `type`
(`BUSINESS` | `ACCOUNTING_FIRM` | `PERSONAL`), optional `nui` (`^\d{9}$`, unique
across tenants → `NUI_TAKEN`), optional VAT number (`^K\d{9}$`, only when
`vatRegistered`), optional `municipalityId` that must exist, plus
`owner.email` and `owner.fullName`.

The owner is the first membership and gets the top role for the tenant type:
`BUSINESS` → `BUSINESS_OWNER`, `ACCOUNTING_FIRM` → `ACCOUNTANT_SENIOR`,
`PERSONAL` → `CITIZEN`. If the email already belongs to an account, that account
is linked instead of duplicated and the existing password keeps working. If no
password is supplied the API generates one (`Tf-…`, 15 characters) and returns it
**once**; only the bcrypt hash is stored.

**Suspension is enforced, not decorative.** `permissionsAndTenant` and `login`
both refuse a tenant whose `status` is not `ACTIVE`, so a suspended organisation
cannot sign in or use an existing session (`403 TENANT_SUSPENDED`). Reactivating
restores access without touching a single row of data.

**Audit.** `organisation.created`, `organisation.status_changed` and
`organisation.updated` are recorded in the affected tenant's hash chain with the
administrator's `actor_email`, and surface in `GET /v1/platform/activity`.

## 3. Permission catalogue

Permissions are `resource:action` strings, checked with `can(principal, permission, resource?)`.

**Documents** `document:read`, `document:upload`, `document:approve`, `document:reject`, `document:delete`
**Ledger** `ledger:read`, `ledger:write`
**Tax** `tax:compute`, `declaration:prepare`, `declaration:approve`, `declaration:submit`
**Property** `property:read`, `property:manage`, `property_bill:upload`, `property_bill:dispute`
**Payroll** `employee:read`, `employee:manage`, `payroll:run`, `payroll:approve`, `payslip:read_all`, `payslip:read_own`
**Payments** `payment:read`, `payment:instruct`, `payment:authorise`, `payment:reconcile`
**Risk** `risk:read`, `risk:acknowledge`, `risk:institution_read`
**Assistant** `assistant:use`
**Reporting** `report:read`, `report:export`, `report:institution_read`
**Administration** `tenant:manage`, `user:invite`, `user:manage`, `role:assign`, `settings:manage`
**Institution** `institution:dashboard`, `grant:manage`, `case:read`, `case:manage`, `case:assign`
**Platform** `rulepack:manage`, `audit:read`, `audit:read_all`, `platform:admin`

## 4. Permission matrix (abridged; ✅ = granted)

| Permission | Citizen | BizOwner | BizAdmin | Accountant | AcctSenior | Payroll | PayrollAppr | Viewer | MunOfficer | MunSupervisor | TaxAdmin | Auditor |
| --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| document:read | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | | | | |
| document:upload | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | | | | | | |
| document:approve | ✅ | ✅ | | ✅ | ✅ | | | | | | | |
| document:delete | ✅ | ✅ | ✅ | ✅ | ✅ | | | | | | | |
| ledger:read | ✅ | ✅ | ✅ | ✅ | ✅ | | | ✅ | | | | |
| tax:compute | ✅ | ✅ | ✅ | ✅ | ✅ | | | | | | | |
| declaration:prepare | ✅ | ✅ | | ✅ | ✅ | | | | | | | |
| declaration:approve | ✅ | ✅ | | | ✅ | | | | | | | |
| declaration:submit | ✅ | ✅ | | | ✅ | | | | | | | |
| property:manage | ✅ | ✅ | ✅ | ✅ | ✅ | | | | | | | |
| property_bill:upload | ✅ | ✅ | ✅ | ✅ | ✅ | | | | | | | |
| employee:manage | | ✅ | ✅ | ✅ | ✅ | ✅ | | | | | | |
| payroll:run | | ✅ | | ✅ | ✅ | ✅ | | | | | | |
| payroll:approve | | ✅ | | | ✅ | | ✅ | | | | | |
| payslip:read_all | | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | | | | | |
| payment:instruct | ✅ | ✅ | ✅ | ✅ | ✅ | | | | | | | |
| payment:authorise | ✅ | ✅ | | | | | | | | | | |
| payment:reconcile | | ✅ | | ✅ | ✅ | | | | | | | |
| risk:read | ✅ | ✅ | ✅ | ✅ | ✅ | | | ✅ | | | | |
| risk:institution_read | | | | | | | | | ✅ | ✅ | ✅ | ✅ |
| assistant:use | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| report:read | ✅ | ✅ | ✅ | ✅ | ✅ | | | ✅ | | | | |
| report:institution_read | | | | | | | | | ✅ | ✅ | ✅ | ✅ |
| user:invite / role:assign | | ✅ | ✅ | ✅ | ✅ | | | | | | | |
| tenant:manage | | ✅ | ✅ | | | | | | | | | |
| grant:manage | | | | | | | | | | ✅ | | |
| case:manage | | | | | | | | | ✅ | ✅ | | |
| audit:read | | ✅ | | | | | | | | ✅ | ✅ | ✅ |
| rulepack:manage | | | | | | | | | | | | | |

A caller can never assign a role equal to or above their own, and `PLATFORM_ADMIN` is grantable only by another platform admin with an approved change record.

## 5. Attribute-based rules (ABAC)

Applied after RBAC, per request:

1. **Tenant match.** `resource.tenant_id === principal.tenant_id` unless an explicit, unexpired `data_sharing_grant` covers it. Tenant ID is derived from the session, never from the request body or query.
2. **Accountant grants.** The firm's access to a client tenant exists only while an `engagement` row is active; scope limits which tax years are visible.
3. **Self-scope.** `CITIZEN` accesses only records whose `subject_user_id` is themselves.
4. **Institutional scope.** Row is visible if a grant exists matching institution, taxpayer, tax type and period, and the request's stated purpose is recorded. Every such read writes `audit_log(institution.access)` including the grant ID.
5. **Separation of duties.** `declaration.approved_by ≠ declaration.prepared_by`; `payment.authorised_by ≠ payment.created_by`; `payroll_run.approved_by ≠ created_by`.
6. **Period lock.** Writes to a `LOCKED` or `FILED` fiscal period require `platform:admin` plus a reason, and produce an amendment record.
7. **Break-glass.** Platform admins may elevate for incident response only with a mandatory justification; the elevation is time-boxed (60 min), loudly alerted, and reviewable in the audit log.

## 6. Enforcement points

| Layer | Mechanism |
| --- | --- |
| HTTP | `JwtAuthGuard` → `TenantGuard` → `PermissionsGuard(@Require('declaration:approve'))` → controller |
| Service | Resource-loader asserts tenant and ABAC predicates before mutation |
| Query | Repository requires a tenant-scoped filter; raw SQL is wrapped by a guard that injects `app.tenant_id` |
| Database | PostgreSQL RLS policies as defence in depth |
| UI | Server components receive the resolved permission set; components render nothing the API would deny |

## 7. Session and credential policy

* Passwords: bcrypt (cost 12), minimum 12 characters, checked against a breached-password list.
* MFA: TOTP, mandatory for all institutional, `ACCOUNTANT_SENIOR`, and `PLATFORM_ADMIN` roles; optional but nudged for others.
* Access token 15 min, refresh 30 days with rotation and reuse detection (reuse revokes the family).
* Lockout after 5 failed attempts for 15 minutes, with exponential backoff and notification.
* Institutional sessions expire after 30 minutes of inactivity.
* Every authentication event (success, failure, MFA, revocation) is audited with IP and user agent.
