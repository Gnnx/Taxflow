#!/usr/bin/env bash
# Thin wrapper: the implementation lives in reset-demo.mjs (works on Windows
# too), and it refuses to delete the database while the API is still holding it.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec node scripts/reset-demo.mjs "$@"
