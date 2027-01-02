import { defineConfig } from '@playwright/test';
const port = Number(process.env.SHARED_COLONY_QA_PORT || 4910);
export default defineConfig({
  testDir: '../../tests/e2e',
  testMatch: 'shared-colony.spec.ts',
  timeout: 360_000,
  workers: 1,
  projects: [{ name: 'shared-colony', metadata: { uiAudit: true } }],
  expect: { timeout: 30_000 },
  reporter: [['list']],
  use: {
    actionTimeout: 30_000,
    navigationTimeout: 120_000,
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 800 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    launchOptions: {
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        '--use-angle=gl-egl',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  webServer: {
    command: 'node scripts/qa/shared-colony-server.mjs',
    url: `http://127.0.0.1:${port}/api/colonies/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
