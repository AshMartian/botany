import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '../../../tests/e2e',
  testMatch: 'tool-overlay-layering.spec.ts',
  workers: 1,
  timeout: 90000,
  outputDir: '../../../test-results/tool-layering',
  use: {
    baseURL: 'http://127.0.0.1:4876',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    reducedMotion: 'reduce',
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
  projects: [
    {
      name: 'webkit',
      metadata: { uiAudit: true },
      use: {
        browserName: 'webkit',
        launchOptions: { args: [], executablePath: process.env.PLAYWRIGHT_WEBKIT_EXECUTABLE_PATH },
        viewport: { width: 1024, height: 768 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'desktop',
      metadata: { uiAudit: true },
      use: {
        viewport: { width: 1280, height: 820 },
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
    },
    {
      name: 'touch',
      metadata: { uiAudit: true },
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
    {
      name: 'compact',
      metadata: { uiAudit: true },
      use: { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true },
    },
    {
      name: 'landscape',
      metadata: { uiAudit: true },
      use: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: {
    command:
      'AUTOMATION_UX_PORT=4876 VUE_APP_RESOURCES_PATH=/resources/ node scripts/qa/automation-ux-server.mjs',
    url: 'http://127.0.0.1:4876',
    reuseExistingServer: false,
  },
});
