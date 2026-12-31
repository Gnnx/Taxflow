#!/usr/bin/env node
/**
 * Builds the zip you upload to a web host or hand to someone else.
 *
 *   npm run bundle              # source bundle — the host builds it
 *   npm run bundle -- --with-build   # source + compiled API and web app
 *
 * Output goes to artifacts/ (git-ignored) and prints the file name, size and
 * checksum. `--with-build` refuses to run without a build, so the archive can
 * never contain a stale half-compiled app.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, log } from './lib/services.mjs';
import { listFiles, sha256, writeZip } from './lib/zip.mjs';

const withBuild = process.argv.includes('--with-build');
const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const slug = `taxflow-ai-${version}`;
const outDir = path.join(ROOT, 'artifacts');
const target = path.join(outDir, `${slug}${withBuild ? '-prebuilt' : ''}.zip`);

if (withBuild) {
  const missing = [path.join(ROOT, 'apps', 'api', 'dist', 'main.js'), path.join(ROOT, 'apps', 'web', '.next')].filter(
    (file) => !existsSync(file),
  );
  if (missing.length) {
    console.error('✖ --with-build needs a completed build first: npm run build');
    for (const file of missing) console.error(`  missing: ${path.relative(ROOT, file)}`);
    process.exit(1);
  }
}

mkdirSync(outDir, { recursive: true });
rmSync(target, { force: true });

// Everything tracked by git is the source of truth: no node_modules, no .env,
// no local database, no build output that happens to be lying around.
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 })
  .toString()
  .split('\0')
  .filter(Boolean);

const entries = tracked.map((relative) => ({ path: path.join(ROOT, relative), name: `${slug}/${relative}` }));

if (withBuild) {
  const skipBuildNoise = (relative, entry) =>
    entry.isDirectory() && ['cache', 'types', 'diagnostics'].includes(path.basename(relative));
  for (const dir of ['apps/api/dist', 'apps/web/.next']) {
    for (const file of listFiles(path.join(ROOT, dir), skipBuildNoise)) {
      entries.push({ path: file, name: `${slug}/${path.relative(ROOT, file).replaceAll('\\', '/')}` });
    }
  }
}

log(`writing ${path.relative(ROOT, target)} (${entries.length} files)`);
writeZip(target, entries).then(() => {
  const size = (statSync(target).size / (1024 * 1024)).toFixed(1);
  const digest = sha256(target);
  writeFileSync(`${target}.sha256`, `${digest}  ${path.basename(target)}\n`);

  console.log(`
  \u001b[1m${path.basename(target)}\u001b[0m
  ─────────────────────────
  ${size} MB · ${entries.length} files
  sha256 ${digest}

  Upload it to a host with Node 20+, or unpack it and run:
    npm ci            (or npm install)
    npm run build
    npm start
${withBuild ? '\n  Compiled output included — the host can skip `npm run build`.' : ''}
  Full instructions: docs/DEPLOY.md`);
});
