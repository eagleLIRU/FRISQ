import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { localBridge } from './scripts/local-bridge';
import { devApi } from './scripts/dev-api';

export default defineConfig({
  plugins: [
    localBridge(),
    devApi(),
    react(),
    tailwindcss(),
  ],
  // assetsInlineLimit 0: never turn fonts into data: URIs; the content security policy only allows same-origin fonts.
  build: { sourcemap: false, assetsInlineLimit: 0 },
});
