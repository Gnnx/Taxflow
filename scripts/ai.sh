#!/usr/bin/env bash
# Thin wrapper: the launcher lives in ai.mjs (works on Windows too).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec node scripts/ai.mjs "$@"
