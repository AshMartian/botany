import { defineConfig } from '@playwright/test';
import base from './playwright.live-map.config';

// Reuse the exact frozen artifact/backend contract and the existing continuous
// wheel/pinch scenarios. These are input regressions, not timing qualification.
export default defineConfig({
  ...base,
  testMatch: 'atlas-zoom.spec.ts',
  outputDir: `${base.outputDir}-gestures`,
  reporter: [['line'], ['json', { outputFile: `${base.outputDir}-gestures/report.json` }]],
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'touch',
      use: {
        viewport: { width: 393, height: 744 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
});
