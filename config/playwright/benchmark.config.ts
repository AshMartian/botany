import { defineConfig } from '@playwright/test';

// Functional progression only. Timings belong to the calibrated serial runner.
export default defineConfig({
  testDir: '../../tests/e2e',
  testMatch: ['benchmark-progression.spec.ts', 'atlas-zoom.spec.ts'],
  fullyParallel: false,
  workers: 1,
  timeout: 240_000,
  expect: { timeout: 30_000 },
  reporter: 'list',
  outputDir: '../../test-results/benchmark-qa',
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 720 } } },
    {
      name: 'touch',
      use: {
        viewport: { width: 393, height: 647 },
        deviceScaleFactor: 3,
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
  use: {
    baseURL: 'http://127.0.0.1:4177',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        process.env.BENCH_QA_RENDERER === 'hardware'
          ? '--use-angle=gl'
          : '--use-angle=swiftshader-webgl',
        '--enable-unsafe-swiftshader',
      ],
    },
  },
  webServer: {
    command: `npx vite preview --outDir ${process.env.BENCH_BUILD_DIR || 'dist-benchmark'} --host 127.0.0.1 --port 4177 --strictPort`,
    url: 'http://127.0.0.1:4177',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
