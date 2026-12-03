import { defineConfig, devices } from '@playwright/test';

const channel = process.env.PW_CHANNEL ?? 'msedge';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://localhost:4173',
    channel,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    permissions: ['clipboard-read', 'clipboard-write'],
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel }, grep: /@mobile/ },
  ],
  webServer: [
    { command: 'node tests/fixtures/run.ts', url: 'http://127.0.0.1:4599/robots.txt', reuseExistingServer: true, timeout: 30_000, stdout: 'ignore' },
    { command: 'node scripts/e2e-server.mjs', url: 'http://localhost:4173/api/health', reuseExistingServer: true, timeout: 240_000, stdout: 'pipe', stderr: 'pipe' },
  ],
});
