import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '../../tests/e2e',
  testMatch: [
    'viewport-drag.spec.ts',
    'habitat-entry.spec.ts',
    'mobile-navigation.spec.ts',
    'orbital-atlas.spec.ts',
  ],
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: 'list',
  outputDir: '../../test-results/release',
  use: {
    baseURL: 'http://127.0.0.1:4178',
    viewport: { width: 1280, height: 720 },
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
    command: `npx vite preview --outDir ${process.env.BENCH_BUILD_DIR || 'dist-benchmark'} --host 127.0.0.1 --port 4178 --strictPort`,
    url: 'http://127.0.0.1:4178',
    reuseExistingServer: false,
  },
});
