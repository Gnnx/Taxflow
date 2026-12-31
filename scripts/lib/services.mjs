/**
 * Shared helpers for the cross-platform launchers (`dev.mjs`, `ai.mjs`,
 * `reset-demo.mjs`, `server.mjs`). Nothing here shells out to bash, so the same
 * commands work in PowerShell, cmd.exe, macOS and Linux.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const IS_WINDOWS = process.platform === 'win32';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const AI_DIR = path.join(ROOT, 'services', 'ai');
export const VENV_DIR = path.join(AI_DIR, '.venv');
export const VENV_PYTHON = path.join(VENV_DIR, IS_WINDOWS ? 'Scripts' : 'bin', IS_WINDOWS ? 'python.exe' : 'python');

export const config = {
  apiPort: Number(process.env.API_PORT ?? process.env.PORT ?? 4000),
  webPort: Number(process.env.WEB_PORT ?? (process.env.PORT && !process.env.API_PORT ? process.env.PORT : 3000)),
  aiPort: Number(process.env.AI_PORT ?? 8000),
  host: process.env.HOST ?? '0.0.0.0',
};

export function log(message) {
  console.log(`\u001b[36m→\u001b[0m ${message}`);
}

export function fail(message, hint) {
  console.error(`\u001b[31m✖\u001b[0m ${message}`);
  if (hint) console.error(`  ${hint}`);
  process.exit(1);
}

/** Runs a command in the foreground and resolves with its exit code. */
export function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: IS_WINDOWS,
    env: { ...process.env, ...options.env },
    ...options.spawn,
  });
  if (result.error) {
    fail(
      `could not run \`${command}\``,
      IS_WINDOWS
        ? 'Open a new terminal after installing Node, or check that PATH includes C:\\Program Files\\nodejs.'
        : `Is ${command} installed and on your PATH?`,
    );
  }
  return result.status ?? 1;
}

/** Runs a command and returns its trimmed stdout, or null when it fails. */
export function capture(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', shell: IS_WINDOWS });
  if (result.error || result.status !== 0) return null;
  return result.stdout.trim();
}

/** Starts a long-lived child process, prefixing its output with a label. */
export function start(label, command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: options.cwd ?? ROOT,
    env: { ...process.env, ...options.env },
    shell: IS_WINDOWS,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const prefix = `\u001b[2m[${label}]\u001b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) console.log(prefix + line.trimEnd());
    });
  }

  child.on('exit', (code, signal) => {
    if (code !== 0 && code !== null && !signal) {
      console.error(`\u001b[31m✖\u001b[0m ${label} exited with code ${code}`);
    }
  });

  return child;
}

/** Kills a child and everything it started (Windows needs taskkill /T). */
export function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  if (IS_WINDOWS) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

export function commandExists(command) {
  const probe = IS_WINDOWS ? ['where', command] : ['which', command];
  return capture(probe[0], [probe[1]]) !== null;
}

/** Finds a usable Python 3 interpreter, or explains what to install. */
export function findPython() {
  const candidates = [
    process.env.PYTHON_BIN,
    process.env.PYTHON,
    IS_WINDOWS ? 'python' : 'python3',
    'python3',
    'python',
    IS_WINDOWS ? 'py' : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    const version = capture(candidate, ['--version']);
    if (version && /Python 3\.(\d+)/.test(version)) {
      const minor = Number(version.match(/Python 3\.(\d+)/)[1]);
      if (minor >= 10) return candidate;
    }
  }
  return null;
}

/** Creates services/ai/.venv when missing and installs requirements when they change. */
export function ensureAiEnvironment({ quiet = false } = {}) {
  if (existsSync(VENV_PYTHON)) {
    installRequirementsIfChanged(quiet);
    return VENV_PYTHON;
  }

  const python = findPython();
  if (!python) {
    fail(
      'Python 3.10+ is required for the AI service and was not found.',
      IS_WINDOWS
        ? 'Install it from https://www.python.org/downloads/windows (tick "Add python.exe to PATH"), then run this again. The web app and API work without it; set AI_ENABLED=false to skip the AI service.'
        : 'Install python3 (apt install python3 python3-venv, brew install python), then run this again.',
    );
  }

  log(`creating the AI virtualenv with ${python} (services/ai/.venv)`);
  const code = run(python, ['-m', 'venv', path.join(AI_DIR, '.venv')]);
  if (code !== 0 || !existsSync(VENV_PYTHON)) {
    fail(
      'could not create the Python virtualenv.',
      IS_WINDOWS ? 'Try: py -3 -m venv services\\ai\\.venv' : 'Try: python3 -m venv services/ai/.venv',
    );
  }
  installRequirementsIfChanged(quiet);
  return VENV_PYTHON;
}

function installRequirementsIfChanged(quiet) {
  const requirements = path.join(AI_DIR, 'requirements.txt');
  const marker = path.join(VENV_DIR, '.requirements.sha');
  const hash = createHash('sha256').update(readFileSync(requirements)).digest('hex');
  if (existsSync(marker) && readFileSync(marker, 'utf8').trim() === hash) return;

  log('installing AI service dependencies (this runs once)');
  const code = run(VENV_PYTHON, ['-m', 'pip', 'install', '--quiet', '--upgrade', 'pip']);
  if (code !== 0) fail('pip upgrade failed', 'Check your network connection and try again.');
  const install = run(VENV_PYTHON, ['-m', 'pip', 'install', '--quiet', '-r', requirements]);
  if (install !== 0) fail('installing requirements failed', 'See the pip output above.');
  writeFileSync(marker, hash);
  if (!quiet) log('AI dependencies installed');
}

/** True when something is already listening on the port. */
export async function portInUse(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(400);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

export async function assertPortFree(port, label) {
  if (await portInUse(port)) {
    fail(
      `port ${port} is already in use (needed by the ${label}).`,
      `Close the program using it, or pick another port, e.g. ${IS_WINDOWS ? 'set WEB_PORT=3001 && npm run dev' : 'WEB_PORT=3001 npm run dev'}.`,
    );
  }
}

/** Polls a URL until it answers, or gives up. */
export async function waitForHttp(url, { timeoutMs = 90_000, intervalMs = 700 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return false;
}

/** The machine's LAN address, so a phone on the same network can reach the app. */
export function lanAddress(port) {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) return `http://${entry.address}:${port}`;
    }
  }
  return null;
}
