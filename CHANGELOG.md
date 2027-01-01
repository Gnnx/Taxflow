# Changelog

All notable changes to TAXFLOW AI are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Releases are cut with `npm run release -- patch "what changed"` — see
[`docs/RELEASING.md`](docs/RELEASING.md). Every entry below corresponds to a tagged
GitHub release.

## [Unreleased]

_The app can now be uploaded and run as a website without building anything_

### Added

- **A ready-to-run website bundle.** `npm run website` produces
  `artifacts/taxflow-ai-<version>-website.zip`: the compiled API, the compiled web app,
  the production dependencies, `START.sh` / `START-WINDOWS.cmd`, `.env.example` and a
  `README-WEBSITE.txt` that explains the whole deployment. A host unpacks it and runs
  `node server.mjs` — no `npm install`, no build step, no Python. It is attached to every
  release next to the Windows download (`Website bundle` workflow, on tags and by hand).
- `docs/DEPLOY.md` gained a **Route 0** for that zip, and `.env.example` in the
  repository root documents every variable a deployment can set.
- **`GET /health` on the web app.** Hosts check one URL; this answers `200` with the
  running version when the API behind it is healthy and `503` when it is not, so a load
  balancer or a Render health check needs to know nothing about the two processes.
- `npm run website` also keeps the archive's Unix modes, so `./START.sh` stays executable
  after `unzip` on a Linux host.

### Fixed

- `server.mjs` no longer dies on a production boot without secrets: it generates
  `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` for the process and says loudly that a
  restart will sign everyone out. `START.sh` writes them to `.env` once instead.
- `infra/docker-compose.yml`, `infra/render.yaml`, `infra/.env.example`, `README.md` and
  `docs/DEPLOY.md` asked for `JWT_SECRET`, but the API reads `JWT_ACCESS_SECRET` — a
  production container built from those files refused to start. The names now match the
  code.

## [1.3.2] - 2027-01-01

_Corporate details can be corrected by the platform administrator_

### Added

- **The platform administrator can correct an organisation's details.** A corporate
  is registered once, from a form somebody types by hand, and a wrong business number,
  a misspelled registered name or the wrong municipality then travels into every
  document and declaration that organisation produces. Each row in the console now has
  **Edit**, which opens the stored values and lets the administrator fix the registered
  name, display name, business number (NUI), VAT number and VAT flag, industry,
  municipality and status.

  Only the fields that actually change are written, and they are recorded in the audit
  chain with the value they had before — a correction is as visible as the original
  entry. The kind of organisation (a business never becomes an institution), its
  members and its data (documents, computations, declarations) are out of reach, and a
  correction never rewrites documents that were already issued.

  The rules are the registration rules: the NUI is 9 digits and cannot belong to
  another organisation, a VAT number looks like `K811234567` and requires the VAT flag,
  an empty VAT number clears it, an empty display name falls back to the registered
  name, and the municipality must exist. A patch that matches what is stored writes
  nothing at all.

### Changed

- `PATCH v1/platform/tenants/:id` accepts `legalName`, `vatNumber` and
  `municipalityId` in addition to the fields it already took, and answers with
  `{ tenant, changed }` so a caller can tell a real correction from a no-op. The
  platform list and detail endpoints now carry `municipality_id`, and the detail
  endpoint carries `vat_number`, so the console can prefill the form from the row.

## [1.3.1] - 2027-01-01

_Password setup for a corporate created by the administrator: the first sign-in asks only for the new password_

### Added

- **`INSTALL.cmd` in the Windows download.** It installs TAXFLOW AI for the current
  user — copies the app to `%LOCALAPPDATA%\Programs\TAXFLOW AI`, creates a Desktop and a
  Start-menu shortcut and registers a normal *Apps & features* entry — with no
  administrator rights. `UNINSTALL.cmd` reverses it and asks before deleting the data
  folder. The portable route (`TAXFLOW AI.cmd` in the extracted folder) still works
  unchanged, and the installer never overwrites an existing `data\`.

### Changed

- **A corporate created by the platform administrator asks only for the new password
  at the first sign-in.** Signing in with the temporary password already proves the
  owner had it, so the gate does not expect it a second time: a current-password value
  that an older client still posts on that first change is ignored instead of blocking
  the owner. Every later password change still has to prove the current credential.
- The gate now explains a refused password in the reader's language (too weak, same as
  the temporary one, session expired) instead of passing the API's English message
  through, and offers **"Not you? Sign in with another account"** so somebody handed
  the wrong credentials is not trapped on it.

### Fixed

- `README.md` and `docs/WINDOWS.md` claimed "68 API tests"; the suite has 112.

## [1.3.0] - 2026-12-31

_Platform console: administrators create, list, suspend and audit corporates in the app_

## [1.2.2] - 2026-12-31

_Fix the portable build on Windows (npm.cmd needs a shell)_

## [1.2.1] - 2026-12-31

_Build and attach the portable Windows download on every release tag_

## [1.2.0] - 2026-12-31

_Portable Windows app: unzip and double-click, no Node or command prompt_

### Added

- **Portable Windows app.** `npm run portable` builds
  `taxflow-ai-<version>-windows-x64.zip`, which is published on every GitHub release. It
  carries its own Node runtime (`runtime\node.exe`, taken from the npm registry so no
  nodejs.org access is needed), the compiled API and web app, and the production
  dependencies installed for **win32** (`npm ci --omit=dev --os=win32 --cpu=x64`). Unzip,
  double-click `TAXFLOW AI.cmd`, and the app starts and opens the browser — no Node, no
  npm, no Python, no command prompt, no administrator rights.
- `packaging/windows/launch.mjs` — the launcher those shortcuts run. It picks the next
  free port, keeps the database, documents, log, `url.txt` and generated JWT secrets in
  `data\` next to the app, starts `server.mjs` with the bundled runtime in production
  mode, opens the browser once the web app answers, and stops the API when the window
  closes. Standard library only, so the same file can be tested on Linux.
- `packaging/windows/` also ships `ADD DESKTOP SHORTCUT.cmd` (Desktop + Start-menu icon),
  a window-less `.vbs` start, `STOP TAXFLOW AI.cmd`, and an offline `README-FIRST.txt`.
- `docs/WINDOWS.md` now leads with the download ("Option A") and keeps the from-source
  route as "Option B".

## [1.1.2] - 2026-12-31

_Clarify git clone/git pull for Windows and that the ZIP is not a repository_

## [1.1.1] - 2026-12-31

_Fix the storage test on Windows, which was failing the new Windows CI job_

## [1.1.0] - 2026-12-31

_Windows launchers, single-port npm start, upload bundle, storage path fix_

### Added

- **Windows support.** Every launcher is now a Node script — `scripts/dev.mjs`,
  `ai.mjs`, `reset-demo.mjs`, `release.mjs` — so `npm run dev` works in PowerShell and
  cmd.exe exactly as it does on macOS and Linux. The old `npm run dev` shelled out to
  `bash scripts/dev.sh`, which is what produced `'bash' is not recognized as an internal
  or external command` (and, in an administrator shell, `npm.ps1 cannot be loaded`).
  The `.sh` files remain as thin wrappers around the Node implementations.
- **`server.mjs` / `npm start`** — a single-port production entry point: it starts the
  API on a private port, waits for its health check, optionally starts the Python AI
  service, and serves the web app on `$PORT`. This is the command a host runs, and the one
  shape of deployment that works on cPanel/Passenger, Render, Railway or a VPS.
- **`npm run bundle`** — packages the app for upload: a source zip, or
  `--with-build` for source plus compiled API and web app, with size and SHA-256 printed.
  Includes a dependency-free ZIP writer, so bundling needs nothing but Node.
- **Docs:** [`docs/WINDOWS.md`](docs/WINDOWS.md) (prerequisites, every error message and
  its fix, data locations) and [`docs/DEPLOY.md`](docs/DEPLOY.md) (host matrix,
  environment table, cPanel notes, failure modes).
- `FRAME_ANCESTORS` to allow an explicit set of origins to embed the app, and
  `NEXT_DIST_DIR` so a production build can sit next to a running dev server.
- A Windows CI job that installs, runs the API tests and type-checks the web app.

### Changed

- The web production start honours an injected `PORT` instead of pinning 3000.
- The launchers pin `PGLITE_DATA_DIR` and `STORAGE_DIR` to absolute paths inside the
  repository, so starting the app from a different directory on Windows no longer creates
  a second, empty database somewhere else.
- `npm run reset:demo` refuses to delete the database while the API still holds it, and
  says so, instead of leaving PGlite with half-deleted files.

### Fixed

- `npm run dev` failing on Windows with `'bash' is not recognized`.
- The AI virtualenv being looked up at `.venv/bin/python` only — Windows uses
  `.venv\Scripts\python.exe`, so the AI service never started there.
- A busy port now reports which port, which service, and how to change it, instead of an
  `EADDRINUSE` stack trace.
- The AI service degrades cleanly when Python is absent: `npm run dev` starts the web app
  and API with `AI_ENABLED=false` instead of failing on the missing interpreter.
- **An absolute `STORAGE_DIR` was silently ignored.** Document paths were built with
  `path.join(cwd, STORAGE_DIR)`, which glues an absolute path onto the working directory
  instead of using it, so uploads configured for a mounted disk landed inside the app
  folder and would be lost on the next deploy. Now resolved with `path.resolve`, the
  traversal guard compares against the resolved base with a separator boundary, and three
  tests cover absolute paths, relative paths and `../` keys.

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

[Unreleased]: https://github.com/Gnnx/Taxflow/compare/v1.3.2...HEAD
[1.3.2]: https://github.com/Gnnx/Taxflow/releases/tag/v1.3.2
[1.3.1]: https://github.com/Gnnx/Taxflow/releases/tag/v1.3.1
[1.3.0]: https://github.com/Gnnx/Taxflow/releases/tag/v1.3.0
[1.2.2]: https://github.com/Gnnx/Taxflow/releases/tag/v1.2.2
[1.2.1]: https://github.com/Gnnx/Taxflow/releases/tag/v1.2.1
[1.2.0]: https://github.com/Gnnx/Taxflow/releases/tag/v1.2.0
[1.1.2]: https://github.com/Gnnx/Taxflow/releases/tag/v1.1.2
[1.1.1]: https://github.com/Gnnx/Taxflow/releases/tag/v1.1.1
[1.1.0]: https://github.com/Gnnx/Taxflow/releases/tag/v1.1.0
[1.0.0]: https://github.com/Gnnx/Taxflow/releases/tag/v1.0.0
