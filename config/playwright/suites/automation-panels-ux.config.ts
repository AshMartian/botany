import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '../../../tests/e2e',
  testMatch: ['automation-panels-ux.spec.ts'],
  outputDir: '../../../test-results/automation-panels-ux',
  timeout: 90000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4282',
    actionTimeout: 12000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      headless: true,
      args: ['--no-sandbox'],
    },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'touch',
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
    {
      name: 'compact',
      use: { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true },
    },
    {
      name: 'landscape',
      use: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true },
    },
  ],
  webServer: {
    command: 'VUE_APP_RESOURCES_PATH=/resources/ node scripts/qa/automation-ux-server.mjs',
    url: 'http://127.0.0.1:4282',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
