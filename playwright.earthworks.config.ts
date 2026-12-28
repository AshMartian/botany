import { defineConfig } from '@playwright/test';
import path from 'node:path';
const url = process.env.EARTHWORKS_QA_URL,
  output = process.env.EARTHWORKS_QA_OUTPUT;
if (!url || !/^https?:\/\//.test(url))
  throw Error('EARTHWORKS_QA_URL must identify an already-served production artifact.');
if (!output || !path.isAbsolute(output) || !output.startsWith('/mnt/sammy/'))
  throw Error('EARTHWORKS_QA_OUTPUT must be an absolute external QA volume path.');
const hardware = process.env.EARTHWORKS_EXPECT_HARDWARE === '1';
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: 'earthworks.spec.ts',
  timeout: 180_000,
  expect: { timeout: 25_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  outputDir: path.join(output, 'artifacts'),
  reporter: [['list'], ['json', { outputFile: path.join(output, 'results.json') }]],
  use: {
    baseURL: url,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        hardware ? '--use-angle=gl' : '--use-angle=swiftshader-webgl',
        ...(hardware ? [] : ['--enable-unsafe-swiftshader']),
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
    {
      name: 'phone-touch',
      use: {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
