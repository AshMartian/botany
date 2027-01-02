import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '../../../tests/e2e',
  testMatch: ['catalog-drag.spec.ts', 'catalog-game.spec.ts'],
  outputDir: '../../../test-results/catalog-game',
  timeout: 180000,
  expect: { timeout: 20000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4284',
    viewport: { width: 1280, height: 820 },
    actionTimeout: 15000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: {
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
    command:
      'AUTOMATION_UX_PORT=4284 VUE_APP_RESOURCES_PATH=/resources/ node scripts/qa/automation-ux-server.mjs',
    url: 'http://127.0.0.1:4284',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
