#!/usr/bin/env node
/**
 * Starts only the AI service (FastAPI on :8000), creating its virtualenv and
 * installing dependencies on first run. Cross-platform counterpart of ai.sh.
 */
import path from 'node:path';
import { AI_DIR, config, ensureAiEnvironment, log } from './lib/services.mjs';

const python = ensureAiEnvironment();
log(`TAXFLOW AI listening on http://localhost:${config.aiPort}`);

const { spawn } = await import('node:child_process');
const child = spawn(
  python,
  ['-m', 'uvicorn', 'app.main:app', '--app-dir', 'services/ai', '--host', config.host, '--port', String(config.aiPort)],
  { cwd: path.resolve(AI_DIR, '..', '..'), stdio: 'inherit', env: process.env },
);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code) => process.exit(code ?? 0));
