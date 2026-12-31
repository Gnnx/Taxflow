#!/usr/bin/env node
/**
 * Builds the portable Windows download: a folder you unzip and double-click.
 *
 *   npm run build && npm run portable
 *
 * The archive contains a Windows Node runtime (taken from the npm registry, so
 * no access to nodejs.org is needed), the compiled API and web app, the
 * production dependencies installed *for win32* (`npm ci --os=win32`), and the
 * launchers from `packaging/windows`. Nothing has to be installed on the
 * machine that runs it — no Node, no npm, no Python, no command prompt.
 *
 * Output: artifacts/taxflow-ai-<version>-windows-x64.zip (+ .sha256)
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { IS_WINDOWS, ROOT, fail, log } from './lib/services.mjs';
import { listFiles, sha256, writeZip } from './lib/zip.mjs';

const npm = IS_WINDOWS ? 'npm.cmd' : 'npm';
const nodeVersion = process.env.WINDOWS_NODE_VERSION ?? '22.22.0';
const args = new Set(process.argv.slice(2));

const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const folderName = `TAXFLOW AI ${version}`;
const work = path.join(ROOT, 'artifacts', 'windows');
const stage = path.join(work, folderName);
const cache = path.join(work, 'cache');
const target = path.join(ROOT, 'artifacts', `taxflow-ai-${version}-windows-x64.zip`);

/**
 * Runs a command and stops on failure.
 *
 * On Windows `npm` is `npm.cmd`, and Node refuses to spawn a .cmd without a
 * shell (spawnSync npm.cmd EINVAL). So the command is joined into a single
 * quoted string and handed to cmd.exe there; elsewhere it is spawned directly.
 */
function run(command, commandArgs, options = {}) {
  const quote = (value) => (/[\s"]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
  const result = IS_WINDOWS
    ? spawnSync([command, ...commandArgs.map(quote)].join(' '), { cwd: ROOT, stdio: 'inherit', shell: true, ...options })
    : spawnSync(command, commandArgs, { cwd: ROOT, stdio: 'inherit', ...options });
  if (result.error) fail(`could not run ${command}`, result.error.message);
  if (result.status !== 0) fail(`${command} ${commandArgs.join(' ')} failed`, `exit code ${result.status}`);
  return result;
}

// ------------------------------------------------------------------- 1. build
const buildOutputs = [path.join(ROOT, 'apps', 'api', 'dist', 'main.js'), path.join(ROOT, 'apps', 'web', '.next')];
if (buildOutputs.some((file) => !existsSync(file))) {
  if (args.has('--no-build')) fail('missing build output', 'run: npm run build');
  log('building the API and the web app first');
  run(npm, ['run', 'build']);
}

// ------------------------------------------------------------------ 2. stage
log(`staging ${path.relative(ROOT, stage)}`);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
mkdirSync(cache, { recursive: true });

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 })
  .toString()
  .split('\0')
  .filter(Boolean)
  // The launchers are copied below with Windows line endings, and packaging/ is
  // build input, not part of the app.
  .filter((relative) => !relative.startsWith('packaging/'));

for (const relative of tracked) {
  const from = path.join(ROOT, relative);
  if (!existsSync(from)) continue;
  const to = path.join(stage, relative);
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(from, to);
}

const skip = (relative, entry) =>
  entry.isDirectory() && ['cache', 'types', 'diagnostics'].includes(path.basename(relative)) && relative.includes('.next');
for (const dir of ['apps/api/dist', 'apps/web/.next']) {
  for (const file of listFiles(path.join(ROOT, dir), skip)) {
    const to = path.join(stage, path.relative(ROOT, file));
    mkdirSync(path.dirname(to), { recursive: true });
    cpSync(file, to);
  }
}

// ------------------------------------------------- 3. dependencies for win32
log('installing the production dependencies for Windows (npm ci --os=win32)');
const installArgs = ['ci', '--omit=dev', '--os=win32', '--cpu=x64', '--ignore-scripts', '--no-audit', '--no-fund'];
const install = spawnSync(npm, installArgs, {
  cwd: stage,
  stdio: 'inherit',
  ...(IS_WINDOWS ? { shell: true } : {}),
});
if (install.error) fail('could not run npm', install.error.message);
if (install.status !== 0) {
  log('that npm refused --os/--cpu — installing the dependencies without them');
  run(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage });
}

// Native toolchains and the compiler are build-time only: `next start` never
// compiles anything, so the SWC binary is dead weight in the download.
for (const dead of ['@next/swc-win32-x64-msvc', '@next/swc-linux-x64-gnu', '@next/swc-linux-x64-musl', '@img/sharp-wasm32']) {
  rmSync(path.join(stage, 'node_modules', ...dead.split('/')), { recursive: true, force: true });
}
rmSync(path.join(stage, 'apps', 'web', '.next', 'cache'), { recursive: true, force: true });
rmSync(path.join(stage, 'apps', 'web', '.next', 'types'), { recursive: true, force: true });
rmSync(path.join(stage, 'apps', 'api', '.data'), { recursive: true, force: true });

if (!existsSync(path.join(stage, 'node_modules', 'next'))) {
  fail('node_modules/next is missing after the install', 'the dependency install did not produce a runnable app');
}

// ------------------------------------------------------- 4. Windows runtime
const tarball = path.join(cache, `node-win-x64-${nodeVersion}.tgz`);
if (!existsSync(tarball)) {
  log(`downloading the Windows Node runtime ${nodeVersion} from the npm registry`);
  run(npm, ['pack', `node-win-x64@${nodeVersion}`, '--pack-destination', cache]);
}
const unpack = path.join(work, 'unpack');
rmSync(unpack, { recursive: true, force: true });
mkdirSync(unpack, { recursive: true });
run('tar', ['-xzf', tarball, '-C', unpack]);
const nodeExe = path.join(unpack, 'package', 'bin', 'node.exe');
if (!existsSync(nodeExe)) fail('node.exe was not found in the runtime package');
mkdirSync(path.join(stage, 'runtime'), { recursive: true });
cpSync(nodeExe, path.join(stage, 'runtime', 'node.exe'));
rmSync(unpack, { recursive: true, force: true });

// ------------------------------------------------------------- 5. launchers
const crlf = (text) => text.replace(/\r?\n/g, '\r\n');
const launcherDir = path.join(ROOT, 'packaging', 'windows');
for (const file of listFiles(launcherDir)) {
  const name = path.relative(launcherDir, file);
  const destination = path.join(stage, name);
  mkdirSync(path.dirname(destination), { recursive: true });
  const raw = readFileSync(file, 'utf8');
  const windowsText = /\.(cmd|vbs|txt|bat)$/i.test(name) ? crlf(raw) : raw;
  writeFileSync(destination, windowsText);
}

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
    `TAXFLOW AI ${version} — portable Windows app`,
    '',
    `built      ${new Date().toISOString()}`,
    `commit     ${commit}`,
    `runtime    Node ${nodeVersion} (runtime\\node.exe)`,
    '',
    'Start:      double-click "TAXFLOW AI.cmd"',
    'Shortcut:   run "ADD DESKTOP SHORTCUT.cmd" once',
    'Stop:       close the window (or run "STOP TAXFLOW AI.cmd")',
    '',
    'Source and releases: https://github.com/Gnnx/Taxflow',
    '',
  ].join('\r\n'),
);

// ----------------------------------------------------------------- 6. zip it
const entries = listFiles(stage).map((file) => ({
  path: file,
  name: `${folderName}/${path.relative(stage, file).replaceAll('\\', '/')}`,
}));

const unpackedMb = Number(
  (entries.reduce((total, entry) => total + statSync(entry.path).size, 0) / (1024 * 1024)).toFixed(1),
);
log(`writing ${path.relative(ROOT, target)} (${entries.length} files, ${unpackedMb} MB unpacked)`);
rmSync(target, { force: true });
await writeZip(target, entries);

const sizeMb = (statSync(target).size / (1024 * 1024)).toFixed(1);
const digest = sha256(target);
writeFileSync(`${target}.sha256`, `${digest}  ${path.basename(target)}\n`);

console.log(`
  \u001b[1m${path.basename(target)}\u001b[0m
  ────────────────────────────────────────────
  ${sizeMb} MB zipped · ${unpackedMb} MB unpacked · ${entries.length} files
  sha256 ${digest}

  Upload it to a GitHub release, then on the Windows PC:
    1. download and extract the ZIP (Extract All)
    2. double-click  TAXFLOW AI.cmd
    3. the browser opens on its own — sign in with besnik.gashi@example.com / Taxflow!2026

  Nothing needs to be installed: the Node runtime is inside runtime\\node.exe.
`);
