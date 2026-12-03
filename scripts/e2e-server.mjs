// Builds the production bundle and serves it with the Cloudflare runtime (workerd) on a fresh local D1 database.
// Used by Playwright (`npm run test:e2e`). State lives in .wrangler/e2e-state and is wiped on every start.
import { spawnSync, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const state = join(root, '.wrangler', 'e2e-state');
rmSync(state, { recursive: true, force: true });

const env = { ...process.env, CLOUDFLARE_ENV: 'e2e', WEBDOC_STATE_DIR: state };
const run = (args) => {
  const r = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run([join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'd1', 'migrations', 'apply', 'webdoc', '--local', '--persist-to', state]);
run([join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build']);

const child = spawn(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', '4173', '--strictPort', '--host', 'localhost'], { cwd: root, env, stdio: 'inherit' });
const stop = () => child.kill();
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', (code) => process.exit(code ?? 0));
