import { defineConfig } from '@playwright/test';
import base from '../../../playwright.config';

const port = Number(process.env.PIONEER_WRECK_LAYOUT_PORT || 4891);
const url = `http://127.0.0.1:${port}`;
export default defineConfig({
  ...base,
  testMatch: ['pioneer-wreck-layout.spec.ts'],
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../../test-results/pioneer-wreck-layout',
  use: {
    ...base.use,
    baseURL: url,
    viewport: { width: 844, height: 390 },
    isMobile: true,
    hasTouch: true,
    trace: 'off',
    video: 'off',
    launchOptions: {
      ...base.use?.launchOptions,
      executablePath: '/usr/bin/chromium-browser',
      args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl-egl', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
    },
  },
  webServer: {
    command: `VUE_APP_RESOURCES_PATH=/resources/ npm run dev:play -- --host 127.0.0.1 --port ${port} --strictPort`,
    url,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
