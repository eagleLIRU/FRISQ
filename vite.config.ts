import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import { localBridge } from './scripts/local-bridge';

// WEBDOC_STATE_DIR isolates local D1 state (used by the e2e environment so tests never touch dev data).
const stateDir = process.env.WEBDOC_STATE_DIR;

export default defineConfig({
  plugins: [
    localBridge(),
    react(),
    tailwindcss(),
    cloudflare({ persistState: stateDir ? { path: stateDir } : true }),
  ],
  // assetsInlineLimit 0: never turn fonts into data: URIs; the content security policy only allows same-origin fonts.
  build: { sourcemap: false, assetsInlineLimit: 0 },
});
