import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '../../../tests/e2e',
  testMatch: ['excavator-seams.spec.ts', 'excavator-realism.spec.ts'],
  timeout: 240000,
  expect: { timeout: 30000 },
  workers: 1,
  metadata: { uiAudit: true },
  reporter: 'list',
  use: {
    baseURL: process.env.EXCAVATOR_URL || 'http://127.0.0.1:4388',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: '/usr/bin/chromium-browser',
      headless: true,
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        process.platform === 'linux' ? '--use-angle=gl-egl' : '--use-angle=gl',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  projects: [
    { name: 'high-desktop', use: { viewport: { width: 984, height: 773 }, deviceScaleFactor: 2 } },
    { name: 'balanced-desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'low-tablet',
      use: { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true },
    },
  ],
  webServer: process.env.EXCAVATOR_URL
    ? undefined
    : {
        command: 'VUE_APP_RESOURCES_PATH=/resources/ node scripts/qa/excavator-server.mjs',
        url: 'http://127.0.0.1:4388',
        reuseExistingServer: false,
        timeout: 60000,
      },
});
