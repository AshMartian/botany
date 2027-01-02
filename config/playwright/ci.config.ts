import { defineConfig, devices } from '@playwright/test';

// Cheap browser checks against the exact compiled application, without the
// dev server, debug fixtures, remote terrain or a native toolchain.
export default defineConfig({
  testDir: '../../tests/smoke',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  failOnFlakyTests: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  globalTimeout: 5 * 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report/smoke' }]],
  outputDir: '../../test-results/smoke',
  use: {
    baseURL: 'http://127.0.0.1:4180',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'npm run preview:app',
    url: 'http://127.0.0.1:4180',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
