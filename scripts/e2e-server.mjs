// Builds the production bundle and serves it with the same API handler the Vercel Function uses, on an in-memory
// PostgreSQL (PGlite) with the Supabase migrations applied. Used by Playwright (`npm run test:e2e`).
import { spawnSync, spawn } from 'node:child_process';
import { join } from 'node:path';

const root = process.cwd();
// Re-scans of one host wait 3 seconds in this test environment (journey.spec.ts relies on it).
// The fixture sites run on loopback. Allow exactly those origins for this test server only (never set in production).
const fixtureOrigins = [4599, 4600, 4601, 4602, 4603].map((port) => `http://127.0.0.1:${port}`).join(',');
const env = { ...process.env, FRISQ_DEV_DB: 'pglite', DEV_ALLOW_ORIGINS: fixtureOrigins, SAME_HOST_COOLDOWN_SECONDS: '3' };
const run = (args) => {
  const r = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run([join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build']);

const child = spawn(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', '4173', '--strictPort', '--host', 'localhost'], { cwd: root, env, stdio: 'inherit' });
const stop = () => child.kill();
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => process.exit(code ?? 0));
