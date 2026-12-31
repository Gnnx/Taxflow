#!/usr/bin/env node
/**
 * Drops the embedded database and stored documents so the next start re-seeds
 * the demo dataset. Cross-platform counterpart of reset-demo.sh.
 *
 *   npm run reset:demo     (stop the API first — PGlite is single-writer)
 */
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { ROOT, config, log, portInUse } from './lib/services.mjs';

const dataDir = path.join(ROOT, 'apps', 'api', '.data');

if (await portInUse(config.apiPort)) {
  console.error(`\u001b[31m✖\u001b[0m the API is still running on :${config.apiPort}.`);
  console.error('  Stop it (Ctrl-C in the terminal running `npm run dev`), then run this again:');
  console.error('  the embedded database must not be open while its files are deleted.');
  process.exit(1);
}

if (!existsSync(dataDir)) {
  log('nothing to reset — the database is already gone and will be seeded on next start');
  process.exit(0);
}

log(`removing ${path.relative(ROOT, dataDir)} (database + stored documents)`);
rmSync(dataDir, { recursive: true, force: true });
log('done — run `npm run dev` and the demo dataset will be recreated');
