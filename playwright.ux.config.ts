import { defineConfig } from '@playwright/test';
import base from './playwright.progression.config';
export default defineConfig({
  ...base,
  outputDir: 'test-results/ux',
  testMatch: ['gameplay-ux.spec.ts'],
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'touch',
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
    {
      name: 'compact',
      use: { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true },
    },
    {
      name: 'landscape',
      use: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true },
    },
  ],
});
