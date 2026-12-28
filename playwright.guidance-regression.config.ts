import { defineConfig } from '@playwright/test';
import base from './playwright.guidance.config';

// Same frozen production URL and explicit output contract; never starts a source server.
export default defineConfig({
  ...base,
  timeout: 240_000,
  testMatch: undefined,
  projects: [
    {
      name: 'desktop',
      testMatch: [
        'viewport-drag.spec.ts', 'habitat-entry.spec.ts', 'mobile-navigation.spec.ts',
        'orbital-atlas.spec.ts', 'atlas-zoom.spec.ts', 'projected-minimap.spec.ts',
      ],
      use: { viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'touch',
      testMatch: ['atlas-zoom.spec.ts', 'projected-minimap.spec.ts'],
      use: { viewport: { width: 393, height: 744 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
    },
  ],
});
