#!/usr/bin/env sh
# Starts TAXFLOW AI on this machine or on a host's shell.
#
#   ./START.sh              # writes .env on the first run, then serves on $PORT
#   PORT=8080 ./START.sh    # a host usually injects PORT itself
#
# Nothing is installed: the app is already built and node_modules is in place.
# The only requirement is Node.js 20+ on the PATH.
set -eu
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not on the PATH." >&2
  echo "Install Node 20 or newer from https://nodejs.org and run this again." >&2
  exit 1
fi

# A production boot refuses to start without secrets, and a host that only runs
# `node server.mjs` has nowhere to put them. This file is that place; it is
# created once and never overwritten, so sessions survive a restart.
if [ ! -f .env ]; then
  echo "→ first start: writing .env with fresh secrets (keep this file, do not commit it)"
  # One -e: separate ones do not share their scope. Written to a temporary file
  # first so a failure cannot leave a half-written .env behind.
  node -e "const c=require('node:crypto');console.log('JWT_ACCESS_SECRET='+c.randomBytes(32).toString('hex'));console.log('JWT_REFRESH_SECRET='+c.randomBytes(32).toString('hex'))" > .env.tmp
  printf 'NODE_ENV=production\n' >> .env.tmp
  printf 'AI_ENABLED=false\n' >> .env.tmp
  mv .env.tmp .env
fi

set -a
# shellcheck disable=SC1091
. ./.env
set +a

echo "→ TAXFLOW AI starting on port ${PORT:-3000} (log below; Ctrl+C stops it)"
exec node server.mjs
