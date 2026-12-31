#!/usr/bin/env bash
# Thin wrapper kept for muscle memory: the real implementation is release.mjs,
# which runs on Windows, macOS and Linux alike.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec node scripts/release.mjs "$@"
