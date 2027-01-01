#!/usr/bin/env node
/**
 * Builds the **website bundle**: the folder you upload to a web host, already
 * compiled, with its dependencies installed, so the host runs one command.
 *
 *   npm run build && npm run website        # artifacts/taxflow-ai-<v>-website.zip
 *   npm run website -- --out /tmp/x.zip     # somewhere else (CI keeps it small)
 *   npm run website -- --no-build           # trust the existing build output
 *
 * The Windows download carries its own Node runtime because the person using it
 * may have nothing installed; a web host always has Node, so this bundle leaves
 * the runtime out and installs the production dependencies *for the host's own
 * platform* instead (npm ci --omit=dev). What is left is exactly what
 * `node server.mjs` needs: the compiled API, the compiled web app, node_modules,
 * the launchers and the deployment docs. Nothing to npm install, nothing to
 * compile, no Python requirement.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IS_WINDOWS, ROOT, fail as failAndExit, log } from './lib/services.mjs';
import { listFiles, sha256, writeZip } from './lib/zip.mjs';

/**
 * CI runs this and nobody reads the log. GitHub turns an `::error::` line into an
 * annotation on the job, which stays readable through the API — so every way this
 * script can give up says *why* in a place a person can find.
 */
const annotate = (message) => {
  const single = String(message ?? 'unknown error').replace(/\r?\n/g, ' ').slice(0, 900);
  console.log(`::error title=website bundle::${single}`);
};
const fail = (message, hint) => {
  annotate(hint ? `${message} — ${hint}` : message);
  failAndExit(message, hint);
};
const notice = (message) => console.log(`::notice title=website bundle::${String(message).replace(/\r?\n/g, ' ')}`);
process.on('uncaughtException', (error) => fail(error?.stack ?? error));
process.on('unhandledRejection', (reason) => fail(reason?.stack ?? reason));

const npm = IS_WINDOWS ? 'npm.cmd' : 'npm';
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
};

const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const slug = `taxflow-ai-${version}`;

/**
 * Staging goes outside the repository by default: it is a few hundred megabytes
 * and it is not an artefact anyone keeps. Only the .zip lands in artifacts/.
 */
const stage = path.join(value('--stage') ?? path.join(os.tmpdir(), 'taxflow-website'), slug);
const target = path.resolve(value('--out') ?? path.join(ROOT, 'artifacts', `${slug}-website.zip`));

const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    stdio: 'inherit',
    shell: IS_WINDOWS && command === npm,
    ...options,
  });
  if (result.error) fail(`could not run ${command}`, result.error.message);
  if (result.status !== 0) fail(`${command} ${args.join(' ')} failed`, `exit code ${result.status}`);
};

notice(`start: node ${process.version} in ${process.cwd()}, stage ${stage}`);

// ------------------------------------------------------------------- 1. build
const buildOutputs = [path.join(ROOT, 'apps', 'api', 'dist', 'main.js'), path.join(ROOT, 'apps', 'web', '.next')];
if (buildOutputs.some((file) => !existsSync(file))) {
  if (flag('--no-build')) fail('missing build output', 'run: npm run build');
  log('building the API and the web app first');
  run(npm, ['run', 'build']);
}

// ------------------------------------------------------------------- 2. stage
log(`staging ${stage}`);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

// Tracked files are the source of truth: no node_modules, no .env, no local
// database. packaging/ is build input (the launchers are copied below).
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 })
  .toString()
  .split('\0')
  .filter(Boolean)
  .filter((relative) => !relative.startsWith('packaging/') && !relative.startsWith('artifacts/'));

for (const relative of tracked) {
  const from = path.join(ROOT, relative);
  if (!existsSync(from)) continue;
  const to = path.join(stage, relative);
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(from, to);
}

// `.env.example` documents the deployment; it is tracked, but a bundle built from
// a working tree that has not committed it yet must still carry it.
const envExample = path.join(ROOT, '.env.example');
if (existsSync(envExample) && !existsSync(path.join(stage, '.env.example'))) {
  cpSync(envExample, path.join(stage, '.env.example'));
}

const skipBuildNoise = (relative, entry) =>
  entry.isDirectory() && ['cache', 'types', 'diagnostics'].includes(path.basename(relative)) && relative.includes('.next');
for (const dir of ['apps/api/dist', 'apps/web/.next']) {
  for (const file of listFiles(path.join(ROOT, dir), skipBuildNoise)) {
    const to = path.join(stage, path.relative(ROOT, file));
    mkdirSync(path.dirname(to), { recursive: true });
    cpSync(file, to);
  }
}

notice(`staged ${tracked.length} tracked files plus the build output`);

// ------------------------------------------------------------ 3. dependencies
// Installed for the platform that runs the build, which is the platform the
// host runs: linux/x64 on every CI runner and every container host. A bundle
// built on a Mac or Windows host is still fine — the host installs nothing, it
// just needs a Node that can load these binary modules, so keep native modules
// out of the picture: `next start` needs none of the SWC compilers.
log('installing the production dependencies for the host (npm ci --omit=dev)');
run(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage });

for (const dead of ['@next/swc-win32-x64-msvc', '@next/swc-linux-x64-gnu', '@next/swc-linux-x64-musl', '@next/swc-darwin-arm64', '@img/sharp-wasm32']) {
  rmSync(path.join(stage, 'node_modules', ...dead.split('/')), { recursive: true, force: true });
}
rmSync(path.join(stage, 'apps', 'api', '.data'), { recursive: true, force: true });
rmSync(path.join(stage, 'services', 'ai', '.venv'), { recursive: true, force: true });

notice('production dependencies installed');

if (!existsSync(path.join(stage, 'node_modules', 'next'))) {
  fail('node_modules/next is missing after the install', 'the dependency install did not produce a runnable app');
}
if (!existsSync(path.join(stage, 'apps', 'web', '.next', 'BUILD_ID'))) {
  fail('apps/web/.next/BUILD_ID is missing', 'the web app was not built — run: npm run build');
}

// --------------------------------------------------------------- 4. launchers
const launcherDir = path.join(ROOT, 'packaging', 'website');
for (const file of listFiles(launcherDir)) {
  const name = path.relative(launcherDir, file);
  const destination = path.join(stage, name);
  mkdirSync(path.dirname(destination), { recursive: true });
  const raw = readFileSync(file, 'utf8');
  // The Windows launcher needs CRLF; everything else stays as written.
  writeFileSync(destination, /\.(cmd|bat|txt)$/i.test(name) ? raw.replace(/\r?\n/g, '\r\n') : raw);
}
chmodSync(path.join(stage, 'START.sh'), 0o755);

const commit = (() => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT }).toString().trim();
  } catch {
    return 'unknown';
  }
})();
writeFileSync(
  path.join(stage, 'VERSION.txt'),
  [
    `TAXFLOW AI ${version} — website build`,
    '',
    `built      ${new Date().toISOString()}`,
    `commit     ${commit}`,
    `node       ${process.version} (the host needs Node 20 or newer)`,
    '',
    'Start:      ./START.sh        (Linux, macOS, any host shell)',
    '            START-WINDOWS.cmd (Windows with Node installed)',
    '            node server.mjs   (what a host should run as the start command)',
    'Open:       http://localhost:3000',
    '',
    'Source and releases: https://github.com/Gnnx/Taxflow',
    'Deployment guide:    docs/DEPLOY.md',
    '',
  ].join('\n'),
);

// ------------------------------------------------------------------- 5. zip it
const entries = listFiles(stage).map((file) => ({
  path: file,
  name: `${slug}-website/${path.relative(stage, file).replaceAll('\\', '/')}`,
}));

const unpackedMb = Number(
  (entries.reduce((total, entry) => total + statSync(entry.path).size, 0) / (1024 * 1024)).toFixed(1),
);
mkdirSync(path.dirname(target), { recursive: true });
rmSync(target, { force: true });
log(`writing ${path.relative(ROOT, target)} (${entries.length} files, ${unpackedMb} MB unpacked)`);
await writeZip(target, entries);

const sizeMb = (statSync(target).size / (1024 * 1024)).toFixed(1);
const digest = sha256(target);
writeFileSync(`${target}.sha256`, `${digest}  ${path.basename(target)}\n`);
rmSync(stage, { recursive: true, force: true });

console.log(`
  \u001b[1m${path.basename(target)}\u001b[0m
  ────────────────────────────────────────────
  ${sizeMb} MB zipped · ${unpackedMb} MB unpacked · ${entries.length} files
  sha256 ${digest}

  Upload it to a web host with Node 20+, unpack it and run one command:
    ./START.sh          (or: node server.mjs)
  Nothing installs, nothing compiles — the dependencies are inside.

  First sign-in: admin@taxflow.example / Taxflow!2026
  Deployment guide: docs/DEPLOY.md
`);
