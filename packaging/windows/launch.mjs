#!/usr/bin/env node
/**
 * Portable launcher for the Windows download.
 *
 * It is started by `TAXFLOW AI.cmd` (or the window-less .vbs) and does the
 * things a person should not have to think about:
 *
 *   - finds a free port, so a second copy or a busy 3000 does not kill the run
 *   - keeps the database, documents, log and secrets in `data\` next to the app
 *   - generates the JWT secrets on first run (production mode refuses to boot
 *     without them)
 *   - starts `server.mjs` with the bundled `runtime\node.exe`
 *   - waits until the web app answers, then opens the default browser
 *   - stops the API when this window closes
 *
 * It only uses the standard library and works on any platform, so the same file
 * can be tested on Linux/macOS with `node packaging/windows/launch.mjs`.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// launch.mjs sits at the root of the downloaded folder, next to server.mjs,
// runtime\node.exe and data\.
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, 'data');
const LOG_FILE = path.join(DATA, 'taxflow.log');
const IS_WINDOWS = process.platform === 'win32';
const OPEN_BROWSER = !process.argv.includes('--no-browser');
const FIRST_PORT = Number(process.env.TAXFLOW_PORT ?? 3000);

const out = (line = '') => console.log(line);

// ---------------------------------------------------------------- utilities
function isFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

async function freePort(start, span = 40) {
  for (let port = start; port < start + span; port += 1) {
    if (await isFree(port)) return port;
  }
  throw new Error(`no free port between ${start} and ${start + span}`);
}

/** Random secrets, saved once so sessions survive a restart. */
function secrets() {
  const file = path.join(DATA, 'secrets.json');
  if (existsSync(file)) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (saved.access?.length >= 32 && saved.refresh?.length >= 32) return saved;
    } catch {
      /* regenerate below */
    }
  }
  const generated = {
    access: randomBytes(32).toString('hex'),
    refresh: randomBytes(32).toString('hex'),
  };
  writeFileSync(file, `${JSON.stringify(generated, null, 2)}\n`, { mode: 0o600 });
  return generated;
}

function openBrowser(url) {
  if (!OPEN_BROWSER) return;
  try {
    if (IS_WINDOWS) {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    out(`  Open ${url} in your browser.`);
  }
}

async function waitForServer(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

// ---------------------------------------------------------------- run
mkdirSync(DATA, { recursive: true });
appendFileSync(LOG_FILE, `\n=== ${new Date().toISOString()} TAXFLOW AI starting ===\n`);

const serverEntry = path.join(ROOT, 'server.mjs');
if (!existsSync(serverEntry)) {
  console.error('\n  TAXFLOW AI cannot start: server.mjs is missing.');
  console.error('  The folder was not extracted completely — extract the ZIP again.\n');
  process.exit(1);
}

const webPort = await freePort(FIRST_PORT);
const apiPort = await freePort(webPort + 100);
const keys = secrets();

const url = `http://localhost:${webPort}`;
writeFileSync(path.join(DATA, 'url.txt'), `${url}\n`);

const env = {
  ...process.env,
  NODE_ENV: 'production',
  HOST: '127.0.0.1',
  PORT: String(webPort),
  API_INTERNAL_PORT: String(apiPort),
  WEB_ORIGIN: url,
  AI_ENABLED: 'false',
  SEED_DEMO_DATA: 'true',
  PGLITE_DATA_DIR: path.join(DATA, 'pgdata'),
  STORAGE_DIR: path.join(DATA, 'documents'),
  JWT_ACCESS_SECRET: keys.access,
  JWT_REFRESH_SECRET: keys.refresh,
};

out('');
out('  TAXFLOW AI');
out('  ----------');
out(`  Starting on ${url}`);
out('  The first start creates the demo database — about 20 seconds.');
out('');

const child = spawn(process.execPath, [serverEntry], {
  cwd: ROOT,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});

const forward = (stream, target) => {
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    target.write(chunk);
    try {
      appendFileSync(LOG_FILE, chunk);
    } catch {
      /* the disk is full or the file is locked — the console still works */
    }
  });
};
forward(child.stdout, process.stdout);
forward(child.stderr, process.stderr);

let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  try {
    child.kill();
  } catch {
    /* already gone */
  }
  setTimeout(() => process.exit(code), 300);
};
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
child.on('exit', (code) => {
  if (stopping) return;
  out('');
  out(`  TAXFLOW AI stopped unexpectedly (exit code ${code}).`);
  out(`  Details are in ${LOG_FILE}`);
  process.exit(code ?? 1);
});

const ready = await waitForServer(`${url}/login`, 180_000);
if (!ready) {
  out('');
  out('  TAXFLOW AI did not answer in time.');
  out(`  Open ${LOG_FILE} and look at the last lines.`);
  stop(1);
} else {
  out('');
  out('  TAXFLOW AI is ready.');
  out(`  ${url}`);
  out('  Sign in with besnik.gashi@example.com / Taxflow!2026');
  out('');
  out('  Keep this window open while you use the app.');
  out('  Closing the window (or pressing Ctrl-C) stops TAXFLOW AI.');
  out('');
  openBrowser(url);
}
