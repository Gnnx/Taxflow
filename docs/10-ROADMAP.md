# 10 — Development Roadmap

## 1. Shape of the programme

Four phases over ~20 months with a small senior team. Each phase ends with something a real user can rely on, and each phase's exit is gated by security and legal review — not by features shipped.

| Phase | Duration | Exit criteria |
| --- | --- | --- |
| 1 — MVP | Months 1–5 | A real SME can file a correct VAT return from uploaded invoices; a citizen can track property tax bills |
| 2 — Advanced automation | Months 6–11 | Payroll posted end-to-end; anomaly detection live; payment reconciliation with real bank statements |
| 3 — Institutional | Months 12–17 | A municipality runs property-tax workflows; authorised data sharing with full audit |
| 4 — Expansion | Months 18–24 | Second jurisdiction live through configuration only, third language shipped |

## 2. Phase 1 — MVP (months 1–5)

| Workstream | Deliverables |
| --- | --- |
| Identity | Registration, login, MFA, tenants, memberships, roles |
| Documents | Upload (PDF/JPG/PNG), OCR, extraction, validation, dedup, review + approve |
| Tax core | Rule-pack store, engine kernel, VAT + CIT + PIT calculations, derivation UI |
| Property tax | Property registry (no cadastral), bill upload, comparison, obligation tracking |
| Assistant | Grounded Q&A over the tenant's own data with rule citations |
| Reporting | Monthly VAT pack, P&L summary, obligation calendar |
| Platform | Audit log, notifications, i18n (sq/en), CI, staging, backups |

**Gate.** External security review; golden-file tests green; rule pack `LEGALLY_VERIFIED` for VAT/CIT/PIT by a licensed advisor; 10 design-partner SMEs onboarded.

## 3. Phase 2 — Advanced automation (months 6–11)

Payroll module (employees, contracts, runs, payslips, posting), declaration preparation with reconciliation gates, advanced anomaly detection (cohort z-scores, sequence analysis), payment reconciliation against imported bank statements, automated reminders (email/SMS), accountant firm portal with multi-client switching and bulk operations.

**Gate.** Payroll reconciliation to zero on two full months for five tenants; false-positive rate on risk signals below 15%; SOC2-style control documentation started.

## 4. Phase 3 — Institutional integration (months 12–17)

Only begins once written agreements exist. Authorised APIs for declaration submission and payment status; municipal property-tax workflows (batch billing import, dispute handling, collection dashboards); payment-provider integration with SCA; institutional reporting suite; advanced audit tooling; DPIA completed and signed; joint operational runbooks with the institutions.

**Gate.** Signed agreements, completed DPIA, penetration test on institutional surfaces, joint acceptance testing, data-sharing grant model reviewed by counsel.

## 5. Phase 4 — Expansion (months 18–24)

Jurisdiction abstraction (rule packs, calendars, authority adapters, currency, numbering), second country pilot via configuration, additional languages (tr, de, it based on diaspora demand), international accounting integrations (bank feeds, e-invoicing formats), partner API and marketplace.

**Gate.** A new jurisdiction launched with **zero code changes**, only rule packs and configuration — that is the definition of done for the abstraction.

## 6. Team

| Role | Phase 1 | Phase 2 | Phase 3 |
| --- | --- | --- | --- |
| Tech lead / architect | 1 | 1 | 1 |
| Backend engineers | 2 | 2 | 3 |
| Frontend engineers | 2 | 2 | 2 |
| ML/AI engineer | 1 | 1 | 1 |
| Tax specialist (licensed) | 0.5 | 1 | 1 |
| Product designer | 1 | 1 | 1 |
| DevOps / security | 0.5 | 1 | 1 |
| QA | 0.5 | 1 | 1 |
| Compliance / legal counsel | 0.25 | 0.5 | 1 |

## 7. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Rule values wrong or stale | Critical — wrong filings | Per-rule verification, four-eyes publication, drift alerts, advisor on retainer, dated packs |
| AI extraction errors reaching the ledger | High | Confidence gates, mandatory human approval, full evidence trail, easy correction |
| Institutional integration stalls politically | High | Platform is fully useful taxpayer-side first; integration is additive |
| Cross-tenant data exposure | Critical | Defence in depth (code + RLS), tenant-scoped tests, pen tests, least privilege |
| Trust deficit ("another tax spy") | High | Citizen-first framing, no automatic reporting, transparent audit, opt-out of AI |
| Cost of OCR at scale | Medium | Local-first extraction, caching by document hash, batch scheduling |
| Talent for Kosovo tax specifics | Medium | Documented rule packs, partnership with local accounting firms |
| Regulatory change (health insurance, e-invoicing) | Medium | Rule packs are data; a new tax type is a pack + a form mapping, not a rewrite |

## 8. KPIs

* **Accuracy**: ≥ 99.5% of engine outputs match an independent recomputation; extraction money-field accuracy ≥ 97%.
* **Timeliness**: 95% of obligations detected ≥ 14 days before due date.
* **Adoption**: weekly active tenants, documents processed per tenant, declarations prepared through the platform.
* **Trust**: assistant grounding rate 100%, human-approval coverage 100% on consequential actions.
* **Reliability**: 99.9% API availability, p95 API latency < 300 ms, p95 extraction < 20 s.

## 9. Go-live checklist (per phase)

- [ ] Rule pack signed off and marked `LEGALLY_VERIFIED`
- [ ] Golden-file and regression suites green
- [ ] Penetration test closed (no open high/critical)
- [ ] RLS verified with a cross-tenant test harness
- [ ] Backups restored successfully in a drill
- [ ] Audit log integrity verified end-to-end
- [ ] Runbooks published: incident, breach, degraded AI, rule rollback
- [ ] DPIA and processor agreements in place
- [ ] Support rota and escalation path staffed
- [ ] In-product legal notices reviewed by counsel
