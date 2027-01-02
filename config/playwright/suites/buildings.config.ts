import { defineConfig } from '@playwright/test';
import base from '../../../playwright.config';

const port = Number(process.env.BUILDING_QA_PORT || 4287);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error('BUILDING_QA_PORT must be an unprivileged TCP port.');
const url = `http://127.0.0.1:${port}`;
// These are source/dev UI fixtures, not a paid progression or timing benchmark.
// Give concurrent runs distinct --output paths to preserve their evidence.
export default defineConfig({
  ...base,
  testMatch: ['building-inspector.spec.ts', 'building-journey.spec.ts'],
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../../test-results/building-interfaces',
  use: { ...base.use, baseURL: url, trace: 'off' },
  webServer:
    process.env.BUILDING_QA_EXTERNAL === '1'
      ? undefined
      : {
          command: `VUE_APP_RESOURCES_PATH=/resources/ npm run dev:play -- --host 127.0.0.1 --port ${port} --strictPort`,
          url,
          reuseExistingServer: false,
          timeout: 60_000,
        },
});
