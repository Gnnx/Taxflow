#!/usr/bin/env node
/**
 * Cuts a release: bumps the version, updates the changelog, runs the checks,
 * commits, tags, pushes and publishes the GitHub release. Works on Windows,
 * macOS and Linux — no bash needed.
 *
 *   npm run release -- patch "Fixed the duplicate invoice threshold"
 *   npm run release -- minor "Adds multi-platform launchers"
 *   npm run release -- 1.4.2 "Hotfix: receipt PDF page size"
 *
 * Environment:
 *   SKIP_CHECKS=1   skip tests, type check and build
 *   SKIP_PUSH=1     commit and tag locally, do not touch the remote
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, capture, fail, log, run } from './lib/services.mjs';

const usage = () => {
  console.log(`usage: npm run release -- <patch|minor|major|x.y.z> "<what changed>"

  patch  bug fixes and small internal changes  1.0.0 -> 1.0.1
  minor  new behaviour, backwards compatible   1.0.0 -> 1.1.0
  major  breaking changes                      1.0.0 -> 2.0.0
  x.y.z  an exact version

Environment:
  SKIP_CHECKS=1   do not run the test suite, the type check or the build
  SKIP_PUSH=1     commit and tag locally, do not touch the remote`);
};

const [bump, ...summaryParts] = process.argv.slice(2);
const summary = summaryParts.join(' ').trim();
if (!bump || !summary) {
  usage();
  process.exit(1);
}

const git = (...args) => capture('git', args);

const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (!branch || branch === 'HEAD') fail('refusing to release from a detached HEAD', 'Check out a branch first.');

const dirty = git('status', '--porcelain', '--untracked-files=no');
if (dirty) {
  fail('the working tree has uncommitted changes — commit or stash them first:', dirty);
}

const current = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const bumpVersion = (version, kind) => {
  const [major, minor, patch] = version.split('.').map(Number);
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
};

let next;
if (['patch', 'minor', 'major'].includes(bump)) next = bumpVersion(current, bump);
else if (/^\d+\.\d+\.\d+$/.test(bump)) next = bump;
else {
  usage();
  process.exit(1);
}

if (next === current) fail(`already at ${current} — nothing to release`, 'Pick a version above it.');
if (git('rev-parse', `v${next}`)) fail(`tag v${next} already exists`, 'Tags are immutable: choose the next version.');

console.log(`\u001b[36m→\u001b[0m releasing v${next} (was v${current}) on ${branch}\n`);

if (process.env.SKIP_CHECKS !== '1') {
  log('API tests');
  if (run('npm', ['test']) !== 0) fail('tests failed — nothing was committed or tagged');
  log('web type check');
  if (run('npm', ['exec', '--workspace', '@taxflow/web', '--', 'tsc', '--noEmit']) !== 0) {
    fail('the type check failed — nothing was committed or tagged');
  }
  log('API build');
  if (run('npm', ['run', 'build', '--workspace', '@taxflow/api']) !== 0) fail('the build failed — nothing was committed or tagged');
}

log('bumping the version files');
if (run(process.execPath, [path.join(ROOT, 'scripts', 'bump-version.mjs'), next, summary]) !== 0) {
  fail('the version bump failed');
}

log('committing');
if (run('git', ['add', '-A']) !== 0) fail('git add failed');
if (run('git', ['commit', '-m', `chore(release): v${next}`, '-m', summary]) !== 0) fail('git commit failed');

log('tagging');
if (run('git', ['tag', '-a', `v${next}`, '-m', `v${next} — ${summary}`]) !== 0) fail('git tag failed');

if (process.env.SKIP_PUSH === '1') {
  log('SKIP_PUSH=1, stopping before the remote');
  console.log(`  git push origin ${branch} && git push origin v${next}`);
  process.exit(0);
}

log(`pushing ${branch}`);
if (run('git', ['push', 'origin', branch]) !== 0) fail('git push failed — the tag was not pushed either');
log(`pushing v${next}`);
if (run('git', ['push', 'origin', `v${next}`]) !== 0) fail('pushing the tag failed');

// Release notes: the changelog section for this version.
const changelog = readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
const start = changelog.indexOf(`## [${next}]`);
let notes = summary;
if (start !== -1) {
  const rest = changelog.slice(start);
  const end = rest.indexOf('\n## [', 1);
  notes = (end === -1 ? rest : rest.slice(0, end)).trim();
}

const notesFile = path.join(mkdtempSync(path.join(os.tmpdir(), 'taxflow-release-')), 'notes.md');
writeFileSync(notesFile, `${summary}\n\n${notes}\n`);

log('publishing the GitHub release');
const published = run('gh', ['release', 'create', `v${next}`, '--title', `v${next}`, '--notes-file', notesFile, '--target', git('rev-parse', 'HEAD')]);
rmSync(path.dirname(notesFile), { recursive: true, force: true });
if (published !== 0) {
  fail(
    'the tag is pushed but the release was not created',
    `Run: gh release create v${next} --title v${next} --generate-notes  (or push the tag again to let the workflow retry)`,
  );
}

const url = capture('gh', ['release', 'view', `v${next}`, '--json', 'url', '-q', '.url']);
console.log(`\n\u001b[32m✔\u001b[0m v${next} released${url ? `: ${url}` : ''}`);
if (existsSync(path.join(ROOT, 'CHANGELOG.md'))) log('reminder: push the branch if the remote rejected it; the tag must match the code');
