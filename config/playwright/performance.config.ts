import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';
export default defineConfig({
  ...base,
  projects: [
    {
      name: 'tablet',
      testMatch: 'performance.spec.ts',
      use: { viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true },
    },
    {
      name: 'desktop',
      testMatch: ['orbital-atlas.spec.ts', 'gameplay.spec.ts'],
      use: { viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false },
    },
    {
      name: 'phone',
      testMatch: 'mobile-navigation.spec.ts',
      use: {
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 1,
      },
    },
  ],
  timeout: 180_000,
  outputDir: '../../test-results/performance-browser',
  reporter: 'list',
  use: {
    ...base.use,
    baseURL: 'http://127.0.0.1:4175',
    viewport: { width: 1180, height: 820 },
    hasTouch: true,
    isMobile: true,
  },
  webServer: {
    command: 'npx vite preview --outDir dist-performance --host 127.0.0.1 --port 4175 --strictPort',
    url: 'http://127.0.0.1:4175',
    reuseExistingServer: true,
  },
});
