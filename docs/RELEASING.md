# Releasing

Every change or fix ships as a version: a commit, a tag, and a GitHub release whose
notes come from the changelog. Nothing is "just pushed" to `main` without a number.

## Cutting a release

```bash
npm run release -- patch "Fixed the duplicate invoice threshold"
npm run release -- minor "Adds multi-period VAT declarations"
npm run release -- major "Renames the declaration statuses"
npm run release -- 1.4.2 "Hotfix: receipt PDF page size"
```

`scripts/release.sh` then, in order:

1. refuses to run on a dirty working tree or a detached HEAD;
2. computes the next version (or takes the exact one you passed);
3. runs the API tests, the web type check and the API build (`SKIP_CHECKS=1` to skip);
4. bumps `package.json` in the root and both workspaces, `package-lock.json`, and the
   generated `APP_VERSION` constants the API and the web app display;
5. moves the pending `## [Unreleased]` changelog content under
   `## [x.y.z] - <date>` with your summary;
6. commits `chore(release): vX.Y.Z`, tags `vX.Y.Z` and pushes both;
7. publishes a GitHub release with the changelog section as its notes.

Use `SKIP_PUSH=1` to do steps 1–6 locally and inspect before pushing.

## What the version touches

| Place | Why |
| --- | --- |
| `package.json`, `apps/api/package.json`, `apps/web/package.json` | canonical version |
| `package-lock.json` | keeping the lock in step avoids a noisy diff at install time |
| `apps/api/src/version.ts` | reported by `GET /health` |
| `apps/web/src/lib/version.ts` | the badge in the sidebar and on the login screen |
| `CHANGELOG.md` | release notes, and the source of truth for what shipped |

Those two `version.ts` files are generated — edit them only through the script.

## Automations

- **CI** (`.github/workflows/ci.yml`) runs on every branch and pull request: API tests
  and build, a real API boot against a fresh database, the web type check and the web
  build, and an import check of the AI service.
- **Release** (`.github/workflows/release.yml`) runs when a `v*` tag is pushed. It fails
  if the tag, the manifests, the generated constants and the changelog disagree, then
  creates or updates the release. Tags made by hand therefore cannot produce a release
  that lies about its contents.

## Writing the entry

Add your change to `## [Unreleased]` in `CHANGELOG.md` as you work, under `Added`,
`Changed`, `Fixed` or `Security`, using the vocabulary of what a user notices — not a
list of files. The summary passed to the script becomes the release's one-line headline.

If the change is a fix, include how it was found and what now prevents a regression
(a test, a guard, a migration). That is the part future-you will need.

## Rolling back

Releases are immutable, so a bad release is followed by a new patch — never a rewrite:

```bash
git revert <commit>
npm run release -- patch "Reverts the broken payroll rounding from v1.4.1"
```
