import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '../../tests/e2e',
  testMatch: ['raised-lake.spec.ts'],
  workers: 1,
  fullyParallel: false,
  timeout: 180000,
  expect: { timeout: 15000 },
  reporter: 'list',
  outputDir: process.env.LAKE_QA_OUTPUT || '../../test-results/raised-lake/production-r1',
  use: {
    baseURL: process.env.LAKE_QA_URL || 'http://127.0.0.1:4386',
    screenshot: 'only-on-failure',
    video: 'on',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl', '--enable-webgl'],
    },
  },
});
