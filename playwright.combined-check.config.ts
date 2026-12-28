import { defineConfig } from '@playwright/test';
import base from '/home/ash/tt-compact-crafting/playwright.buildings.config';
const root = '/home/ash/tt-compact-crafting';
const port = Number(process.env.AUTOMATION_UX_PORT || 4292);
const url = `http://127.0.0.1:${port}`;
export default defineConfig({
  ...base,
  testDir: root + '/tests/e2e',
  outputDir: '/home/ash/Terraform-Together/playtest-results/compact-crafting/consumer-combined-final',
  use: { ...base.use, baseURL: url },
  webServer: {
    command: `VUE_APP_RESOURCES_PATH=/resources/ npm run dev:play -- --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: root,
    url,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
