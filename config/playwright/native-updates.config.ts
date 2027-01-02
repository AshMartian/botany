import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '../../tests/native',
  testMatch: 'updates.spec.ts',
  workers: 1,
  timeout: 180_000,
  outputDir: '../../test-results/native-updates',
  reporter: 'list',
  use: {
    actionTimeout: 15_000,
    baseURL: 'http://127.0.0.1:4971',
    trace: 'retain-on-failure',
    launchOptions: {
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        '--use-angle=swiftshader-webgl',
        '--enable-unsafe-swiftshader',
      ],
    },
  },
  projects: [
    {
      name: 'desktop',
      metadata: { uiAudit: true },
      use: { viewport: { width: 1280, height: 720 } },
    },
    {
      name: 'touch',
      metadata: { uiAudit: true },
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
    {
      name: 'touch-small',
      metadata: { uiAudit: true },
      use: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: {
    command: 'npm run dev:app -- --host 127.0.0.1 --port 4971 --strictPort',
    url: 'http://127.0.0.1:4971',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
