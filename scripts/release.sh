#!/usr/bin/env bash
#
# Cuts a release: bumps the version, updates the changelog, runs the checks,
# commits, tags, pushes and publishes a GitHub release.
#
#   npm run release -- patch "Fixed the duplicate invoice threshold"
#   npm run release -- minor "Adds multi-period VAT declarations"
#   npm run release -- 1.4.2 "Hotfix: receipt PDF page size"
#
# Order of the arguments is the bump (patch|minor|major|x.y.z), then the summary
# that becomes the release note. The summary is required: a release nobody can
# understand is not a release.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

usage() {
  cat <<'EOF'
usage: npm run release -- <patch|minor|major|x.y.z> "<what changed>"

  patch  bug fixes and small internal changes  1.0.0 -> 1.0.1
  minor  new behaviour, backwards compatible   1.0.0 -> 1.1.0
  major  breaking changes                      1.0.0 -> 2.0.0
  x.y.z  an exact version

Environment:
  SKIP_CHECKS=1   do not run the test suite and the type check first
  SKIP_PUSH=1     commit and tag locally, do not touch the remote
EOF
}

BUMP="${1:-}"
SUMMARY="${2:-}"
if [[ -z "$BUMP" || -z "$SUMMARY" ]]; then
  usage
  exit 1
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "gh (GitHub CLI) is required to publish the release" >&2
  exit 1
fi

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$BRANCH" == "HEAD" ]]; then
  echo "refusing to release from a detached HEAD" >&2
  exit 1
fi

if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "working tree has uncommitted changes — commit or stash them first:" >&2
  git status --short --untracked-files=no >&2
  exit 1
fi

CURRENT="$(node -p "require('./package.json').version")"
case "$BUMP" in
  patch | minor | major)
    NEXT="$(node -e "
      const [major, minor, patch] = '${CURRENT}'.split('.').map(Number);
      const bump = '${BUMP}';
      if (bump === 'major') console.log(\`\${major + 1}.0.0\`);
      else if (bump === 'minor') console.log(\`\${major}.\${minor + 1}.0\`);
      else console.log(\`\${major}.\${minor}.\${patch + 1}\`);
    ")"
    ;;
  [0-9]*.[0-9]*.[0-9]*)
    NEXT="$BUMP"
    ;;
  *)
    usage
    exit 1
    ;;
esac

if [[ "$NEXT" == "$CURRENT" ]]; then
  echo "already at $CURRENT — nothing to release" >&2
  exit 1
fi

if git rev-parse "v$NEXT" >/dev/null 2>&1; then
  echo "tag v$NEXT already exists" >&2
  exit 1
fi

echo "==> releasing v$NEXT (was v$CURRENT) on $BRANCH"

if [[ "${SKIP_CHECKS:-0}" != "1" ]]; then
  echo "==> api tests"
  npm test --silent
  echo "==> web type check"
  (cd apps/web && npx tsc --noEmit)
  echo "==> api build"
  npm run build --workspace @taxflow/api --silent
fi

echo "==> bumping version files"
node scripts/bump-version.mjs "$NEXT" "$SUMMARY"

echo "==> committing"
git add -A
git commit -q -m "chore(release): v$NEXT" -m "$SUMMARY"

echo "==> tagging"
git tag -a "v$NEXT" -m "v$NEXT — $SUMMARY"

if [[ "${SKIP_PUSH:-0}" == "1" ]]; then
  echo "==> SKIP_PUSH=1, stopping before the remote"
  echo "    git push origin $BRANCH && git push origin v$NEXT"
  exit 0
fi

echo "==> pushing $BRANCH"
git push -q origin "$BRANCH"
echo "==> pushing v$NEXT"
git push -q origin "v$NEXT"

NOTES="$(mktemp)"
{
  echo "$SUMMARY"
  echo
  node -e "
    const text = require('node:fs').readFileSync('CHANGELOG.md', 'utf8');
    const start = text.indexOf('## [${NEXT}]');
    if (start === -1) process.exit(0);
    const rest = text.slice(start);
    const next = rest.indexOf('\n## [', 1);
    process.stdout.write((next === -1 ? rest : rest.slice(0, next)).trim() + '\n');
  "
} >"$NOTES"

echo "==> publishing GitHub release"
gh release create "v$NEXT" --title "v$NEXT" --notes-file "$NOTES" --target "$(git rev-parse HEAD)"
rm -f "$NOTES"

echo
echo "v$NEXT released: $(gh release view "v$NEXT" --json url -q .url)"
