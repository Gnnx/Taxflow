#!/usr/bin/env bash
# Drops the embedded database and re-seeds the demo dataset on next boot.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "→ stopping a running API (if any)"
pkill -f "node dist/main.js" 2>/dev/null || true
sleep 1

echo "→ removing the embedded PGlite data directory and stored documents"
rm -rf apps/api/.data

echo "→ rebuilding"
npm run build --workspace @taxflow/api >/dev/null

echo "→ starting the API (it migrates and seeds on boot)"
(cd apps/api && node dist/main.js)
