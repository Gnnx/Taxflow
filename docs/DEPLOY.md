# Putting TAXFLOW AI on a website

The app is not a folder of static HTML: it has a server (Next.js), an API (NestJS) and an
optional AI service (FastAPI). So the host needs **Node 20+**, and any host that runs a
Node application works. Shared hosting that only serves PHP cannot run it.

Build the upload package with:

```bash
npm run website                # artifacts/taxflow-ai-<version>-website.zip — ready to run
npm run bundle                 # the source only; the host runs npm ci && npm run build
npm run bundle -- --with-build  # source plus compiled API and web app
```

**`website` is the one to upload when the host should not build anything.** It is
already compiled and its production dependencies are installed, so the host runs
`node server.mjs` and nothing else — no `npm install`, no build step, no Python.

Each zip prints its size and SHA-256 and contains a top-level folder
`taxflow-ai-<version>/`. Nothing machine-specific is inside: no `node_modules`, no
`.env`, no database, no `.git`.

---

## Which host, which route

| You have | Use | What you upload |
| --- | --- | --- |
| A git account (Render, Railway, Fly, Vercel) | connect the repo, they build it | nothing — point at `Gnnx/Taxflow` |
| A host that wants a zip and runs `npm start` | the **website** bundle | `taxflow-ai-<version>-website.zip` |
| A host that wants a zip and builds it itself | the source bundle | `taxflow-ai-<version>.zip` |
| A VPS with Docker | `infra/docker-compose.yml` | the repo or the zip |
| cPanel / Plesk **with a Node.js app** feature | the prebuilt bundle + `server.mjs` | the `.zip` |
| Static-only hosting (Netlify, GitHub Pages, plain cPanel web root) | **not possible** | — the server is required |

---

## Route 0 — the ready-to-run website zip (least work anywhere)

Every release carries `taxflow-ai-<version>-website.zip` next to the Windows app. It is
the whole site in one folder: compiled API, compiled web app, production `node_modules`,
`START.sh`, `START-WINDOWS.cmd`, `.env.example` and `README-WEBSITE.txt`.

1. Upload the zip to the host and unpack it (the folder is `taxflow-ai-<version>-website/`).
2. Set the start command to **`node server.mjs`** (or run `./START.sh`, which writes a
   `.env` with fresh secrets on the first start).
3. Node 20 or newer, **one** instance, and a **persistent disk** for `apps/api/.data`
   (or `DATABASE_URL` to a PostgreSQL).
4. Open the URL the host gives you and sign in with `admin@taxflow.example` /
   `Taxflow!2026`.

That is the whole deployment. `server.mjs` starts the API on a private port, waits for
its health check, then serves the web app on `$PORT`; the browser only ever reaches the
web app, which proxies `/v1/*` server-side.

Notes that save an afternoon:

- **The AI assistant is not in this bundle.** It is a Python service; `AI_ENABLED=false`
  is set for you and every manual path still works. Use Route 3 if you want the
  assistant in production.
- **`NODE_ENV=production` without secrets is not fatal any more.** `server.mjs`
  generates `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET` for the process and warns; sessions
  then die on restart. `START.sh` writes them to `.env` once, which is the durable fix.
- **Hosts that wipe the filesystem** lose the embedded database on every deploy: attach
  a disk, or set `DATABASE_URL`.
- Static-only hosting (GitHub Pages, Netlify's static mode, a plain web root) cannot run
  it — there is a server.

## Route 1 — Render (recommended, least moving parts)

`infra/render.yaml` is a blueprint: PostgreSQL, API, AI service and web app, with JWT
secrets generated for you and a private network between them.

1. Push the repository to your GitHub account (already at `Gnnx/Taxflow`).
2. <https://dashboard.render.com> → **New** → **Blueprint** → pick the repo.
3. Render reads `infra/render.yaml` and creates `taxflow-db`, `taxflow-api`,
   `taxflow-ai`, `taxflow-web`.
4. When the web service has a URL, set `WEB_ORIGIN` on `taxflow-api` to that URL
   (origin only, no trailing slash) and redeploy the API.

The web app is the only public URL. It proxies `/v1/*` server-side, so the browser never
holds a token and CORS stops mattering.

## Route 2 — any Node host that accepts a zip

```bash
npm run website                # -> artifacts/taxflow-ai-<version>-website.zip (ready to run)
npm run bundle                 # -> artifacts/taxflow-ai-<version>.zip (source only)
```

Upload and unpack the website bundle, then on the host:

```bash
./START.sh                # or: PORT=8080 node server.mjs
```

With the source bundle instead, the host does the work:

```bash
npm ci
npm run build
PORT=8080 npm start
```

`npm start` runs `server.mjs`: it starts the API on a private port (4100), waits for its
health check, then serves the web app on `$PORT`. The AI service is started too when
`services/ai/.venv` exists; otherwise the platform runs without it and says so in the log.

Environment variables worth setting (all optional — sane defaults everywhere):

| Variable | Default | Why |
| --- | --- | --- |
| `PORT` | `3000` | the port the host exposes |
| `DATABASE_URL` | embedded PGlite in `apps/api/.data` | point at PostgreSQL for real use |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | generated per boot | **set these** or sessions die on restart |
| `SEED_DEMO_DATA` | `true` for a fresh database | set `false` once you stop wanting demo data |
| `AI_ENABLED` | `true` | `false` runs without the Python service |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | unset | optional hosted models |
| `STORAGE_DIR` | `apps/api/.data/documents` | where uploaded files go |

Two things to know about the embedded database: it is a single file tree, so it needs a
**persistent disk** (Render disks, a volume, not `/tmp`), and only one process may open it.
If your host gives you ephemeral storage, use `DATABASE_URL` with a real PostgreSQL
instead, or your data disappears on the next deploy.

## Route 3 — VPS with Docker

```bash
git clone https://github.com/Gnnx/Taxflow.git && cd Taxflow
cp infra/.env.example infra/.env       # fill in POSTGRES_PASSWORD, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
docker compose -f infra/docker-compose.yml up -d --build
```

Front it with Caddy or nginx for TLS, or let Caddy terminate HTTPS:

```
taxflow.example {
    reverse_proxy 127.0.0.1:3000
}
```

`infra/README.md` covers TLS, secrets, backups and the hardening checklist.

## Route 4 — cPanel / Plesk with "Setup Node.js App"

Only if the panel offers Node.js (Passenger). It runs **one** Node process, which is
exactly what `server.mjs` gives you.

1. Upload and unpack `artifacts/taxflow-ai-<version>-prebuilt.zip` so that `server.mjs`
   is directly inside the application root.
2. In *Setup Node.js App*: application root = that folder, application startup file =
   `server.mjs`, Node version 20 or 22.
3. Run **NPM Install**, then **Restart**.
4. Set the environment variables from the table above in the panel.

The Python AI service cannot run there (no Python runner in Passenger). Set
`AI_ENABLED=false`: extraction and the assistant fall back to the manual path, and the
platform keeps working.

## After the first deploy

- Sign in, open **Settings → Team**, and change the demo passwords — the seeded accounts
  (`besnik.gashi@example.com`, password `Taxflow!2026`) are public knowledge.
- Set `SEED_DEMO_DATA=false` and reseed only when you want the demo dataset back.
- Turn on backups for the database and `STORAGE_DIR`; both hold the only copy of your data.
- `GET /health` reports the running version, so you can confirm which release is live.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `Error: apps/api/dist is missing` | the host skipped the build — run `npm run build` or upload the `--with-build` bundle |
| Login succeeds, then every page bounces to `/login` | `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET` change on restart, or the instance count is >1 |
| `ECONNREFUSED 127.0.0.1:4000` in the web logs | `server.mjs` was not used, so the API never started |
| Data gone after a deploy | ephemeral filesystem — use PostgreSQL or a persistent disk |
| 502 from the host's proxy | the app is not listening on `$PORT`; do not hard-code 3000 in the start command |
| Assistant says it is unavailable | AI service not running; set `AI_ENABLED=false` to make that explicit, or start `npm run dev:ai` |

## Building it yourself

`npm ci` under `NODE_ENV=production` installs only production dependencies, and
`typescript` is a devDependency — so a build step that runs `npm ci && npm run
build` in a production environment fails at `tsc: not found`. Use

    npm ci --include=dev && npm run build

(the root `render.yaml` blueprint does). At runtime nothing from devDependencies
is needed: `node server.mjs` starts the compiled API and `next start`.

## Which hosts can run this

The application is a Node process that keeps a database open on disk — not a
folder of static files. That rules some hosts out entirely and makes others a
two-minute job:

| Host | Works? | Notes |
| --- | --- | --- |
| Render, Railway, Fly.io, a VPS, Docker | yes | one service, start command `node server.mjs` |
| Plesk / cPanel "Setup Node.js App" (Passenger) | usually | the API child on port 4100 must be allowed; some shared hosts block child processes |
| **Netlify, Vercel, Cloudflare Pages, GitHub Pages, "upload the folder and publish"** | **no** | they serve files or short-lived functions: no long-lived process, no writable disk, no database. The Next.js runtime on Netlify hosts `apps/web` alone — the NestJS API and PGlite still need a server |
| Netlify + API elsewhere | advanced | `apps/web` on Netlify (`@netlify/plugin-nextjs`) with `API_URL` pointing at the API's public https URL, `WEB_ORIGIN` set to the Netlify origin and `DATABASE_URL` set for the API |

The shortest public deployment is the blueprint in `render.yaml` at the
repository root: render.com → **New** → **Blueprint** → pick the repository →
**Apply**. It builds (`npm ci && npm run build`), runs `node server.mjs`, and
checks `/health`. On the free plan the filesystem is ephemeral, so a restart
re-seeds the demo accounts; add a disk and `PGLITE_DATA_DIR=/data/pgdata` to
keep data.

## Sign-in problems on a self-hosted instance

Session cookies (`tf_at`, `tf_rt`) are marked `Secure` only when the browser
reached the site over HTTPS, which the app reads from the proxy's
`x-forwarded-proto` header. Preview a deployment with `GET /health`: it returns
the API status, the driver, and the number of accounts (`database.accounts`, 0
means the demo seed never ran — usually a data folder that is not writable or
not persistent).

If your proxy does not forward `x-forwarded-proto`, set `COOKIE_SECURE`
explicitly: `true` on an HTTPS site, `false` on a plain-HTTP one. A `Secure`
cookie sent over `http://` is dropped by the browser, and the user is bounced
straight back to `/login` with a successful password check.

