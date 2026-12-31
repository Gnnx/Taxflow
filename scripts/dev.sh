#!/usr/bin/env bash
# The launcher lives in dev.mjs so the same command works in PowerShell, cmd.exe
# and a POSIX shell. This wrapper just points at it.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec node scripts/dev.mjs "$@"
