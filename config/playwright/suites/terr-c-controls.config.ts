import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '../../../tests/e2e',
  testMatch: ['terr-c-controls.spec.ts', 'excavator-drive.spec.ts'],
  timeout: 240000,
  workers: 1,
  reporter: 'list',
  metadata: { uiAudit: true },
  expect: { timeout: 30000 },
  use: {
    baseURL: process.env.TERR_C_URL || 'http://127.0.0.1:4893',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: '/usr/bin/chromium-browser',
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        '--use-angle=gl-egl',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  webServer: process.env.TERR_C_URL ? undefined : {
    command: 'VUE_APP_RESOURCES_PATH=/resources/ EXCAVATOR_QA_PORT=4893 node scripts/qa/excavator-server.mjs',
    url: 'http://127.0.0.1:4893', reuseExistingServer: false, timeout: 60000,
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'touch',
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
  ],
});
