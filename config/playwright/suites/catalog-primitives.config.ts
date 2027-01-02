import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '../../../tests/e2e',
  testMatch: 'catalog-primitives.spec.ts',
  workers: 1,
  timeout: 30000,
  outputDir: '../../../test-results/catalog-primitives',
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4282',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { args: ['--no-sandbox'] },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 820 } } },
    {
      name: 'touch',
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
    {
      name: 'compact',
      use: { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true },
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
