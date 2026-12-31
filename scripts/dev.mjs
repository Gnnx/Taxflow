#!/usr/bin/env node
/**
 * Starts the whole stack for local development — no bash required, so this is
 * the command that works in PowerShell, cmd.exe, macOS and Linux alike.
 *
 *   npm run dev
 *   WEB_PORT=3001 API_PORT=4001 npm run dev      (bash / PowerShell: $env:WEB_PORT=3001)
 *
 * AI service :8000 · API :4000 · web :3000. Ctrl-C stops everything.
 */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  IS_WINDOWS,
  ROOT,
  config,
  ensureAiEnvironment,
  lanAddress,
  log,
  assertPortFree,
  run,
  start,
  stop,
  waitForHttp,
} from './lib/services.mjs';

const children = [];
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n\u001b[36m→\u001b[0m stopping TAXFLOW AI');
  for (const child of children) stop(child);
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('exit', () => {
  for (const child of children) stop(child);
});

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor < 20) {
  console.error(`\u001b[31m✖\u001b[0m Node 20 or newer is required; this is ${process.versions.node}.`);
  console.error('  Install the LTS build from https://nodejs.org and open a new terminal.');
  process.exit(1);
}

if (!existsSync(path.join(ROOT, 'node_modules'))) {
  log('installing workspace dependencies (first run)');
  if (run('npm', ['install']) !== 0) process.exit(1);
}

log('building the API');
if (run('npm', ['run', 'build', '--workspace', '@taxflow/api']) !== 0) {
  console.error('\u001b[31m✖\u001b[0m the API failed to compile — see the TypeScript errors above.');
  process.exit(1);
}

await assertPortFree(config.apiPort, 'API');
await assertPortFree(config.webPort, 'web app');

// The AI service is optional: without Python the rest still runs, and the
// platform degrades to the manual path exactly as it does in production.
let aiEnabled = process.env.AI_ENABLED !== 'false';
if (aiEnabled) {
  try {
    const python = ensureAiEnvironment();
    await assertPortFree(config.aiPort, 'AI service');
    children.push(
      start('ai', python, ['-m', 'uvicorn', 'app.main:app', '--app-dir', 'services/ai', '--host', config.host, '--port', String(config.aiPort)]),
    );
  } catch {
    aiEnabled = false;
  }
}
if (!aiEnabled) {
  log('AI service disabled — the web app and API run without it (AI_ENABLED=false)');
}

children.push(
  start('api', process.execPath, [path.join(ROOT, 'apps', 'api', 'dist', 'main.js')], {
    env: {
      PORT: String(config.apiPort),
      AI_ENABLED: aiEnabled ? 'true' : 'false',
      AI_SERVICE_URL: `http://127.0.0.1:${config.aiPort}`,
      // Absolute paths: the database and uploaded files always live in the repo,
      // whichever directory the command was started from (matters on Windows).
      PGLITE_DATA_DIR: process.env.PGLITE_DATA_DIR ?? path.join(ROOT, 'apps', 'api', '.data', 'pgdata'),
      STORAGE_DIR: process.env.STORAGE_DIR ?? path.join(ROOT, 'apps', 'api', '.data', 'documents'),
    },
  }),
);

log(`waiting for the API on :${config.apiPort}`);
const apiUp = await waitForHttp(`http://127.0.0.1:${config.apiPort}/health`);
if (!apiUp) {
  console.error('\u001b[31m✖\u001b[0m the API did not answer on /health within 90s.');
  console.error('  Check the [api] lines above; the most common cause is a database file locked by another copy of the API.');
  shutdown(1);
} else {
  // Resolve Next through the web workspace's own resolution rules, so the CLI is
  // found whether npm hoisted it to the root or kept it in apps/web.
  const webRequire = createRequire(path.join(ROOT, 'apps', 'web', 'package.json'));
  const nextBin = webRequire.resolve('next/dist/bin/next');

  children.push(
    start('web', process.execPath, [
      nextBin,
      'dev',
      '-H',
      config.host,
      '-p',
      String(config.webPort),
    ], { cwd: path.join(ROOT, 'apps', 'web'), env: { API_URL: `http://127.0.0.1:${config.apiPort}` } }),
  );

  const lan = lanAddress(config.webPort);
  console.log(`
  \u001b[1mTAXFLOW AI is running\u001b[0m
  ──────────────────────
  Web        http://localhost:${config.webPort}${lan ? `\n  Network    ${lan}   (phone / other devices on the same Wi-Fi)` : ''}
  API        http://localhost:${config.apiPort}/health
  AI service ${aiEnabled ? `http://localhost:${config.aiPort}/healthz` : 'disabled'}

  Sign in with  besnik.gashi@example.com  /  Taxflow!2026
  ${IS_WINDOWS ? 'Press Ctrl-C in this window to stop.' : 'Ctrl-C stops all three.'}
`);
}

await new Promise(() => {});
