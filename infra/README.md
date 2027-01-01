# Infrastructure

Four services, three containers plus PostgreSQL:

| Service | Port | Responsibility |
| --- | --- | --- |
| `web` | 3000 | Next.js UI **and** BFF. Holds the session cookies; the browser never receives an access token. |
| `api` | 4000 | NestJS domain core: auth, tenancy, tax engine, documents, payments, risk, audit. |
| `ai` | 8000 | FastAPI extraction and answer composition. Stateless, no database credentials. |
| `db` | 5432 | PostgreSQL 16. Not published to the host. |

## Local Compose

```bash
cp infra/.env.example infra/.env     # set POSTGRES_PASSWORD, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
docker compose -f infra/docker-compose.yml up --build
```

Then open <http://localhost:3000>. Without `SEED_DEMO_DATA=true` the database starts
empty and you create the first tenant through `/login` → register.

## Production notes

* **TLS terminates in front of `web`.** Only port 3000 should be internet-facing;
  the API and AI ports are internal (`127.0.0.1` only in the sample).
* **Secrets** belong in a manager (Vault, SSM, Kubernetes Secrets), never in the
  compose file. Rotating `JWT_ACCESS_SECRET` invalidates every access token at once.
* **Database roles**: the API connects with a role that owns its schema; run
  migrations as a separate job rather than on application boot in a cluster.
* **Backups**: `pg_dump` nightly plus WAL archiving; uploaded documents live on a
  volume that must be backed up in step with the database so a restore keeps
  `documents` and `document_extractions` consistent.
* **Scaling**: `web` and `api` are stateless and scale horizontally. The AI
  service is stateless too but CPU-bound during OCR — scale it separately.
* **Observability**: every request carries a request id echoed in responses and in
  the audit log; ship the API logs and audit trail to append-only storage.
* **Hardening checklist** — see `docs/09-SECURITY.md` for the full threat model.
