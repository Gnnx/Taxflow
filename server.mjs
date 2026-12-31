#!/usr/bin/env node
/**
 * One command, one port: the entry point a web host runs.
 *
 *   npm run build     # once — compiles the API and the web app
 *   npm start         # serves everything on $PORT (default 3000)
 *
 * The API is started as a child process on a private port; the browser only
 * ever reaches the web app, which proxies /v1/* through its own route handlers.
 * The Python AI service is started too when it is available, and skipped
 * (AI_ENABLED=false) when it is not — the platform degrades to the manual path.
 *
 * Environment: PORT, HOST, AI_PORT, AI_ENABLED=false, DATABASE_URL,
 *              JWT_SECRET, JWT_REFRESH_SECRET, SEED_DEMO
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT, VENV_PYTHON, log } from './scripts/lib/services.mjs';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const API_PORT = Number(process.env.API_INTERNAL_PORT ?? 4100);
const AI_PORT = Number(process.env.AI_PORT ?? 8000);

const webDir = path.join(ROOT, 'apps', 'web');
const apiEntry = path.join(ROOT, 'apps', 'api', 'dist', 'main.js');

if (!existsSync(apiEntry)) {
  console.error('✖ apps/api/dist is missing. Run: npm run build');
  process.exit(1);
}
if (!existsSync(path.join(webDir, '.next'))) {
  console.error('✖ apps/web/.next is missing. Run: npm run build');
  process.exit(1);
}

const children = [];
let shuttingDown = false;
const shutdown = (code = 0) => {
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* already gone */
    }
  }
  setTimeout(() => process.exit(code), 200);
};
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('exit', () => children.forEach((child) => child.kill('SIGTERM')));

async function waitFor(url, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return true;
    } catch {
      /* keep waiting */
    }
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return false;
}

// ---------------------------------------------------------------- AI service
let aiEnabled = process.env.AI_ENABLED !== 'false' && existsSync(VENV_PYTHON);
if (aiEnabled) {
  children.push(
    spawn(VENV_PYTHON, ['-m', 'uvicorn', 'app.main:app', '--app-dir', 'services/ai', '--host', '127.0.0.1', '--port', String(AI_PORT)], {
      cwd: ROOT,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: process.env,
    }),
  );
  log(`AI service starting on :${AI_PORT}`);
} else {
  log('AI service not started (no virtualenv or AI_ENABLED=false) — manual paths still work');
}

// ------------------------------------------------------------------- the API
const api = spawn(process.execPath, [apiEntry], {
  cwd: ROOT,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: {
    ...process.env,
    PORT: String(API_PORT),
    AI_ENABLED: aiEnabled ? 'true' : 'false',
    AI_SERVICE_URL: `http://127.0.0.1:${AI_PORT}`,
    PGLITE_DATA_DIR: process.env.PGLITE_DATA_DIR ?? path.join(ROOT, 'apps', 'api', '.data', 'pgdata'),
    STORAGE_DIR: process.env.STORAGE_DIR ?? path.join(ROOT, 'apps', 'api', '.data', 'documents'),
  },
});
children.push(api);

api.on('exit', (code) => {
  if (shuttingDown) return;
  console.error(`✖ the API exited with code ${code}`);
  shutdown(1);
});

log(`API starting on :${API_PORT}`);
if (!(await waitFor(`http://127.0.0.1:${API_PORT}/health`))) {
  console.error('✖ the API did not become healthy — see the log lines above');
  shutdown(1);
}

// ------------------------------------------------------------------- the web
process.env.API_URL = `http://127.0.0.1:${API_PORT}`;

const { default: next } = await import('next');
const app = next({ dev: false, dir: webDir, hostname: HOST, port: PORT });
await app.prepare();

const handler = app.getRequestHandler();
http
  .createServer((request, response) => handler(request, response))
  .listen(PORT, HOST, () => {
    log(`TAXFLOW AI is live on http://localhost:${PORT} (API on :${API_PORT})`);
  });
