#!/usr/bin/env bash
# Starts the AI service (FastAPI) on :8000, creating its virtualenv on first run.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE="$ROOT/services/ai"
VENV="$SERVICE/.venv"
PYTHON_BIN="${PYTHON_BIN:-python3}"

if [ ! -x "$VENV/bin/python" ]; then
  echo "→ creating virtualenv in services/ai/.venv"
  "$PYTHON_BIN" -m venv "$VENV"
fi

# Install only when the requirements file is newer than the last install marker.
MARKER="$VENV/.requirements.sha"
CURRENT=$(sha256sum "$SERVICE/requirements.txt" | cut -d' ' -f1)
if [ ! -f "$MARKER" ] || [ "$(cat "$MARKER")" != "$CURRENT" ]; then
  echo "→ installing AI service dependencies"
  "$VENV/bin/pip" install --quiet --upgrade pip
  "$VENV/bin/pip" install --quiet -r "$SERVICE/requirements.txt"
  echo "$CURRENT" > "$MARKER"
fi

cd "$ROOT"
echo "→ TAXFLOW AI listening on http://0.0.0.0:${AI_PORT:-8000}"
exec "$VENV/bin/python" -m uvicorn app.main:app \
  --app-dir services/ai \
  --host 0.0.0.0 \
  --port "${AI_PORT:-8000}" \
  "$@"
