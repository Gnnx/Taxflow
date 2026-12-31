# Changelog

All notable changes to TAXFLOW AI are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Releases are cut with `npm run release -- patch "what changed"` — see
[`docs/RELEASING.md`](docs/RELEASING.md). Every entry below corresponds to a tagged
GitHub release.

## [Unreleased]

## [1.0.0] - 2026-12-31

First complete, deployed-as-a-whole release: the domain core, the web application,
the AI service and the deployment scaffolding, verified end to end against a seeded
database.

### Added

- **Tax engine.** Deterministic VAT, CIT, PIT, payroll and municipal property tax with
  a versioned rule pack. Every computation stores its own derivation: rule code, legal
  citation and the expression that produced each figure.
- **Invoice pipeline.** Upload → AI extraction → field-by-field human review → approval
  posts a balanced entry to the ledger. Duplicate detection, validation gates and
  re-extraction are part of the flow.
- **Declarations.** `prepare → review → approve → submit`, plus `amend`, with separation
  of duties and a hard stop on rule packs that are not legally verified unless the user
  explicitly acknowledges it.
- **Payments.** Obligations derived from computations, payment instructions, a separate
  authorisation step, reconciliation against recorded payments and receipts.
- **Risk indicators, reports with CSV export, institution views** for municipal and tax
  administration roles.
- **AI assistant** with grounding: answers must cite the tool payload they came from,
  invented figures are rejected, and derived deltas are accepted.
- **Web application.** Next.js UI and BFF — the browser only talks to one origin, tokens
  live in httpOnly cookies. Albanian (default) and English, 14 screens.
- **AI service.** FastAPI extraction and answer composition, deterministic by default,
  optional hosted models.
- **Infrastructure.** Compose plus non-root Dockerfiles for the three services, a Render
  blueprint, environment template and production notes.
- **Release tooling.** `scripts/release.sh`, CI on every push and PR, and a workflow that
  verifies tags and publishes GitHub releases.

### Fixed

- **Audit chain never verified.** Rows linked to "the last row by `created_at, id`" — a
  random UUID tiebreaker — so same-transaction rows forked the chain, and verification
  filtered by tenant while the chain is global. Migration `003_audit_chain` adds a
  monotonic `seq` and the exact hashed payload; writes take an advisory lock inside the
  caller's transaction; verification recomputes digests over the whole chain and reports
  only the caller's own breaks. Covered by tests against the real migrations.
- **`declarations.prepare()` duplicated computations**, creating six identical VAT rows
  for one period and breaking change attribution.
- **Web proxy doubled the version prefix** (`/v1/v1/...` → 404).
- **Duplicate-suspect approval** returned a 409 with no way forward; the review screen now
  asks for confirmation.
- **Risk dismissal always failed** — the UI sent `{note: null}` where the API requires a
  reason. It now asks for one and stores it with the signal and in the audit trail.
- **Settings offered roles the API rejects** (`BOOKKEEPER`, `EMPLOYEE`,
  `AUDITOR_READONLY`), so invites failed with *Unknown role*.
- **Chat leaked internal period keys** (`2026-12`) into Albanian answers and compared a
  period with itself in change explanations.
- Money columns now return numbers rather than driver-dependent strings.

[Unreleased]: https://github.com/Gnnx/Taxflow/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Gnnx/Taxflow/releases/tag/v1.0.0
