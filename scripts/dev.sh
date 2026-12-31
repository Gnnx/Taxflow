#!/usr/bin/env bash
# Starts the whole stack for local development: API (:4000), AI service (:8000), web (:3000).
# Every process is killed when this script exits (Ctrl-C).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PIDS=()
cleanup() {
  echo
  echo "→ stopping TAXFLOW AI"
  for pid in "${PIDS[@]:-}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

if [ ! -d node_modules ]; then
  echo "→ installing workspace dependencies"
  npm install
fi

echo "→ building the API"
npm run build --workspace @taxflow/api >/dev/null

echo "→ starting AI service (this can install Python dependencies on first run)"
bash scripts/ai.sh > /tmp/taxflow-ai.log 2>&1 &
PIDS+=($!)

echo "→ starting API on :4000"
(cd apps/api && node dist/main.js > /tmp/taxflow-api.log 2>&1) &
PIDS+=($!)

# Wait for the API before starting the web app so the first page load has data.
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:4000/health >/dev/null 2>&1; then break; fi
  sleep 1
done

echo "→ starting web on :3000"
(cd apps/web && npx next dev -H 0.0.0.0 -p 3000) &
PIDS+=($!)

cat <<EOF

  TAXFLOW AI is starting
  ----------------------
  Web        http://localhost:3000
  API        http://localhost:4000/health
  AI service http://localhost:8000/healthz
  Logs       /tmp/taxflow-api.log · /tmp/taxflow-ai.log

  Demo login: besnik.gashi@example.com / Taxflow!2026

EOF

wait
