import { defineConfig } from '@playwright/test';
import base from './playwright.excavator.config';
export default defineConfig({
  ...base,
  testMatch: [
    'regolith-collection.spec.ts',
    'auger-worker.spec.ts',
    'volume-shovel.spec.ts',
    'hybrid-held-shovel.spec.ts',
    'terrain-notification-layout.spec.ts',
    'excavator-realism.spec.ts',
    'excavator-seams.spec.ts',
    'excavator-deep.spec.ts',
    'excavator-gravity.spec.ts',
    'geology-charts.spec.ts',
    'polar-terrain-travel.spec.ts',
  ],
  timeout: 600000,
  outputDir: 'test-results/terrain-boundary-visual',
  use: { ...base.use, baseURL: process.env.TERRAIN_BOUNDARY_URL || 'http://127.0.0.1:4390' },
  webServer: process.env.TERRAIN_BOUNDARY_URL
    ? undefined
    : {
        command: 'VUE_APP_RESOURCES_PATH=/resources/ node scripts/qa/regolith-server.mjs',
        url: 'http://127.0.0.1:4390',
        reuseExistingServer: false,
        timeout: 90000,
      },
});
