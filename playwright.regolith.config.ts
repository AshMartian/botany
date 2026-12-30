import { defineConfig } from '@playwright/test';
import base from './playwright.excavator.config';
export default defineConfig({
  ...base,
  outputDir: 'test-results/regolith-boundary',
  testMatch: 'regolith-collection.spec.ts',
  timeout: 300000,
  use: { ...base.use, baseURL: process.env.REGOLITH_URL || 'http://127.0.0.1:4390' },
  webServer: process.env.REGOLITH_URL
    ? undefined
    : {
        command: 'VUE_APP_RESOURCES_PATH=/resources/ node scripts/qa/regolith-server.mjs',
        url: 'http://127.0.0.1:4390',
        reuseExistingServer: false,
        timeout: 60000,
      },
});
