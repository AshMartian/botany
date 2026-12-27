import { defineConfig } from '@playwright/test';
import base from './playwright.ux.config';
export default defineConfig({
  ...base,
  outputDir: 'test-results/storage',
  testMatch: ['storage-ux.spec.ts', 'tank-storage-ux.spec.ts'],
  use: { ...base.use, baseURL: 'http://127.0.0.1:4183' },
  webServer: {
    command: 'node scripts/qa/storage-server.mjs',
    url: 'http://127.0.0.1:4183',
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
});
