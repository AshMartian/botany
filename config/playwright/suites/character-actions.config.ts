import { defineConfig } from '@playwright/test';
const port = Number(process.env.CHARACTER_QA_PORT || 4391);
export default defineConfig({
  testDir: '../../../tests/e2e',
  testMatch: 'character-collection.spec.ts',
  workers: 1,
  timeout: 120000,
  expect: { timeout: 15000 },
  reporter: 'list',
  outputDir: '../../../test-results/character-actions',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    screenshot: 'only-on-failure',
    trace: 'off',
    launchOptions: {
      args:
        process.env.BENCH_QA_RENDERER === 'hardware'
          ? ['--use-gl=angle', '--use-angle=gl-egl']
          : ['--enable-unsafe-swiftshader'],
    },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'touch',
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
  ],
  webServer: {
    command: `VUE_APP_RESOURCES_PATH=/resources/ AUTOMATION_UX_PORT=${port} node scripts/qa/automation-ux-server.mjs`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 60000,
  },
});
