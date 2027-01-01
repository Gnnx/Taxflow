# 09 — Security and Legal Compliance Architecture

## 1. Threat model (STRIDE, prioritised)

| Threat | Vector | Control |
| --- | --- | --- |
| Spoofing | Credential stuffing, session theft | bcrypt-12, MFA (TOTP), rotating refresh with reuse detection, short-lived access tokens, device/UA binding |
| Tampering | Client-supplied tenant or amount | Tenant derived server-side; amounts recomputed server-side; immutability triggers on financial tables |
| Repudiation | Disputed approval or payment | Append-only audit log with actor, IP, UA, request id, before/after, in the same transaction |
| Information disclosure | Cross-tenant reads, IDOR, leaked storage URLs | Tenant scoping in repository + RLS, GUIDs, 5-minute signed URLs, per-tenant key material |
| Denial of service | Upload floods, assistant abuse | Per-tenant quotas, rate limits, size/type validation, queue backpressure |
| Elevation of privilege | Role tampering, JWT forgery | Server-side permission evaluation, HS256 with rotated secret / RS256 in production, no role in client state |
| Supply chain | Malicious dependency | Lockfile, `npm audit` gate, pinned base images, SBOM, no post-install scripts in production builds |
| Prompt injection | Text inside an uploaded invoice | Document text is untrusted data, never instructions; tools are read-only; injection attempts raise a security signal |
| Model data leakage | External LLM receiving PII | PII redaction before egress; local-first mode; DPA with provider; no training on tenant data |

## 2. Authentication and authorisation

* Password policy per `04-RBAC.md`; breach-list check; no security questions.
* No credential somebody else chose stays usable. An account created by a platform
  administrator — a corporate owner, or a revived account — carries
  `users.must_change_password`, and the API refuses every route except
  `/v1/auth/password` and `/v1/auth/logout` (`403 PASSWORD_CHANGE_REQUIRED`) until
  the owner replaces it. The change revokes every other session of that account,
  so a password that circulated between two people cannot be shared indefinitely.
* MFA mandatory for institutional, senior accountant and platform admin roles.
* Access tokens 15 minutes; refresh 30 days, rotated on every use, family revocation on reuse.
* Session list and remote revocation in settings.
* Authorisation: RBAC + ABAC evaluated per request, with PostgreSQL RLS as defence in depth.
* Break-glass elevation requires justification, is time-boxed and alerting-triggering.

## 3. Cryptography and key management

| Asset | At rest | In transit | Keys |
| --- | --- | --- | --- |
| Passwords | bcrypt cost 12 | TLS 1.2+ | n/a |
| MFA secrets | AES-256-GCM envelope | TLS | KMS |
| Documents | Server-side encryption (SSE-KMS), per-tenant key | TLS, signed URLs | KMS, annual rotation |
| Database | Volume encryption + column encryption for `personal_id_hash`-adjacent fields | TLS, verified certificates | KMS |
| Backups | Encrypted, separate account/region | TLS | KMS |
| Secrets | Managed secret store, injected at runtime | TLS | rotated quarterly |

Application-level envelope encryption is used for fields that must remain unreadable to infrastructure operators even with database access.

## 4. Audit

* Every mutation and every privileged read writes `audit_log` **in the same transaction**; a failure to write the audit row rolls back the mutation.
* Captured: actor, tenant, action, entity, before/after (redacted), IP, user agent, request id, timestamp, outcome.
* Append-only: `REVOKE UPDATE, DELETE` plus a trigger; integrity chain (each row stores `prev_hash`) so deletion or reordering is detectable.
* Institutional access to taxpayer data is a first-class audited action, including the grant id and stated purpose.
* Export: CSV/JSON for the supervisory authority and for internal investigations; 10-year retention.

## 5. Data protection (Kosovo Law No. 06/L-082 on Protection of Personal Data, GDPR-aligned)

| Obligation | Implementation |
| --- | --- |
| Lawful basis | Contract for the service; legal obligation for tax records; explicit consent for optional AI features where applicable |
| Transparency | Layered privacy notice; per-processing-purpose descriptions in the product |
| Data minimisation | Personal ID stored hashed with last 4 digits; no cadastral data; assistant transcripts pseudonymised after 24 months |
| Purpose limitation | Institutional access requires a declared purpose bound to a grant |
| Storage limitation | Retention schedule in `03-DATABASE.md` enforced by a scheduled job |
| Rights (access, rectification, erasure, portability) | Self-service export (JSON+PDF), correction workflow, erasure workflow with documented retention overrides |
| DPIA | Required before Phase 3 institutional deployment; template maintained in `infra/dpia-template.md` |
| Processor agreements | DPA with hosting, OCR and LLM providers; EU/Kosovo data residency |
| Breach notification | 72-hour runbook, incident register, authority + data-subject templates |
| Records of processing | Maintained per module in the security annex |

## 6. AI governance

1. **Registered use cases.** Every AI capability is documented: purpose, data categories, human oversight, failure mode, fallback.
2. **No automated decisions with legal effect.** All outputs are advisory; a human approves declarations, payroll, payments, and document postings.
3. **Right to explanation.** Engine derivations and assistant citations are user-visible artefacts.
4. **Bias and error monitoring.** Extraction accuracy tracked per document source and language; divergence triggers review.
5. **Opt-out.** Tenants may disable AI extraction and use manual entry; the platform remains fully functional.
6. **Provider controls.** Zero-retention settings, no training on customer data, documented sub-processors.

## 7. Application hardening

* Zod/`class-validator` schema validation on every input; allow-lists over deny-lists.
* Parameterised SQL only; no string-built queries; a lint rule forbids template-literal SQL.
* Uploads: MIME sniffing, extension allow-list, size cap (20 MB), magic-byte check, PDF/JS sanitisation, virus scan hook, stored outside the web root.
* Security headers: strict CSP (no `unsafe-inline` for scripts in production), HSTS, `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, frame-ancestors `'none'`.
* CORS locked to the app origin; cookies `httpOnly`, `Secure`, `SameSite=Lax`.
* Dependency and container scanning in CI; secrets scanning pre-commit; no secrets in logs (redaction filter on structured logger).
* Error handling never leaks stack traces or SQL; correlation id returned instead.

## 8. Operational security

* Separate environments with separate credentials; production access by break-glass only, with session recording.
* Least-privilege IAM; no shared accounts; quarterly access review.
* Centralised logs with 12-month hot retention; alerts on auth anomalies, privilege changes, audit-write failures, rule-pack changes, bulk data access.
* Backup: PITR, encrypted, cross-region, quarterly restore drill with documented RTO/RPO.
* Incident response: severity matrix, on-call rota, 72-hour regulatory notification runbook, post-mortems.
* Annual penetration test plus continuous automated DAST; findings tracked to closure with SLAs by severity.

## 9. Legal positioning (important)

* TAXFLOW AI is **not** a tax authority and does not file on a taxpayer's behalf except through officially authorised channels and explicit mandates.
* Integrations with the Tax Administration or municipalities exist only under written agreement and only via officially published APIs.
* Rule packs ship with per-rule verification status; figures derived from `PENDING_REVIEW` rules are visibly marked and blocked from production submission until signed off by a licensed professional.
* The platform states plainly, in-product, that it provides computational assistance and does not constitute legal or tax advice.
* Risk signals are advisory indicators of *possible inconsistency*; they are never determinations of fraud, and the domain model cannot express a penalty or an accusation.
