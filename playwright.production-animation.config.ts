import { defineConfig } from '@playwright/test';
import buildings from './playwright.buildings.config';
export default defineConfig({
  ...buildings,
  testMatch: 'production-animation.spec.ts',
  outputDir: 'test-results/production-animation',
  use: {
    ...buildings.use,
    launchOptions: {
      ...buildings.use?.launchOptions,
      args: buildings.use?.launchOptions?.args?.map((arg) =>
        process.platform === 'linux' && arg === '--use-angle=gl' ? '--use-angle=gl-egl' : arg
      ),
    },
  },
  projects: [
    {
      name: 'desktop',
      metadata: { uiAudit: true },
      use: { viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'touch',
      metadata: { uiAudit: true },
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
});
