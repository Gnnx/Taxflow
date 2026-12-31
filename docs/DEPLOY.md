# Putting TAXFLOW AI on a website

The app is not a folder of static HTML: it has a server (Next.js), an API (NestJS) and an
optional AI service (FastAPI). So the host needs **Node 20+**, and any host that runs a
Node application works. Shared hosting that only serves PHP cannot run it.

Build the upload package with:

```bash
npm run bundle                 # artifacts/taxflow-ai-<version>.zip
npm run bundle -- --with-build  # same, plus compiled API and web app
```

Each zip prints its size and SHA-256 and contains a top-level folder
`taxflow-ai-<version>/`. Nothing machine-specific is inside: no `node_modules`, no
`.env`, no database, no `.git`.

---

## Which host, which route

| You have | Use | What you upload |
| --- | --- | --- |
| A git account (Render, Railway, Fly, Vercel) | connect the repo, they build it | nothing — point at `Gnnx/Taxflow` |
| A host that wants a zip and runs `npm install && npm start` | the bundle | the `.zip` |
| A VPS with Docker | `infra/docker-compose.yml` | the repo or the zip |
| cPanel / Plesk **with a Node.js app** feature | the prebuilt bundle + `server.mjs` | the `.zip` |
| Static-only hosting (Netlify, GitHub Pages, plain cPanel web root) | **not possible** | — the server is required |

---

## Route 1 — Render (recommended, least moving parts)

`infra/render.yaml` is a blueprint: PostgreSQL, API, AI service and web app, with JWT
secrets generated for you and a private network between them.

1. Push the repository to your GitHub account (already at `Gnnx/Taxflow`).
2. <https://dashboard.render.com> → **New** → **Blueprint** → pick the repo.
3. Render reads `infra/render.yaml` and creates `taxflow-db`, `taxflow-api`,
   `taxflow-ai`, `taxflow-web`.
4. When the web service has a URL, set `CORS_ORIGINS` on `taxflow-api` to that URL
   (origin only, no trailing slash) and redeploy the API.

The web app is the only public URL. It proxies `/v1/*` server-side, so the browser never
holds a token and CORS stops mattering.

## Route 2 — any Node host that accepts a zip

```bash
npm run bundle                 # -> artifacts/taxflow-ai-1.1.0.zip
```

Upload and unpack it, then on the host:

```bash
npm install --omit=dev    # or `npm ci` if the lockfile is included
npm run build             # skip when you uploaded the --with-build bundle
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
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | random per boot | **set these** or sessions die on restart |
| `SEED_DEMO` | `true` for a fresh database | set `false` once you stop wanting demo data |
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
cp infra/.env.example infra/.env       # fill in POSTGRES_PASSWORD, JWT_SECRET, JWT_REFRESH_SECRET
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
- Set `SEED_DEMO=false` and reseed only when you want the demo dataset back.
- Turn on backups for the database and `STORAGE_DIR`; both hold the only copy of your data.
- `GET /health` reports the running version, so you can confirm which release is live.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `Error: apps/api/dist is missing` | the host skipped the build — run `npm run build` or upload the `--with-build` bundle |
| Login succeeds, then every page bounces to `/login` | `JWT_SECRET`/`JWT_REFRESH_SECRET` change on restart, or the instance count is >1 |
| `ECONNREFUSED 127.0.0.1:4000` in the web logs | `server.mjs` was not used, so the API never started |
| Data gone after a deploy | ephemeral filesystem — use PostgreSQL or a persistent disk |
| 502 from the host's proxy | the app is not listening on `$PORT`; do not hard-code 3000 in the start command |
| Assistant says it is unavailable | AI service not running; set `AI_ENABLED=false` to make that explicit, or start `npm run dev:ai` |
