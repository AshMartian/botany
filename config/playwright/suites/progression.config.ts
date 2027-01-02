import { defineConfig } from '@playwright/test';
import base from '../../../playwright.config';
export default defineConfig({
  ...base,
  outputDir: '../../../test-results/progression',
  testMatch: ['resource-progression.spec.ts', 'physical-logistics.spec.ts', 'audit-gaps.spec.ts'],
  timeout: 150_000,
  use: {
    ...base.use,
    actionTimeout: 15_000,
    launchOptions: {
      ...base.use?.launchOptions,
      args: base.use?.launchOptions?.args?.map((arg) =>
        arg === '--use-angle=gl' ? '--use-angle=gl-egl' : arg
      ),
    },
    trace: 'retain-on-failure',
    baseURL: 'http://127.0.0.1:4181',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'touch',
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4181',
    url: 'http://127.0.0.1:4181',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
