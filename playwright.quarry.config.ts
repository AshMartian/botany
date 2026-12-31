import { defineConfig } from '@playwright/test';
import base from './playwright.excavator.config';
export default defineConfig({
  ...base,
  testMatch: ['quarry-plan.spec.ts', 'quarry-drive.spec.ts'],
  use: {
    ...base.use,
    actionTimeout: 20000,
    baseURL: process.env.QUARRY_URL || 'http://127.0.0.1:4392',
  },
  projects: [
    ...(base.projects ?? []),
    {
      name: 'portrait-touch',
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
  ],
  webServer: process.env.QUARRY_URL
    ? undefined
    : {
        command:
          'VUE_APP_RESOURCES_PATH=/resources/ EXCAVATOR_QA_PORT=4392 node scripts/qa/excavator-server.mjs',
        url: 'http://127.0.0.1:4392',
        reuseExistingServer: false,
        timeout: 60000,
      },
});
