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
      // This development-only demo route is absent from the app artifact.
      grepInvert: /the habitat keeps camera drags separate from scrollable crew details/,
      testMatch: [
        // The app artifact excludes demo routes. Keep habitat-entry.spec.ts in
        // the development suite; verify saved mission entry here instead.
        'viewport-drag.spec.ts', 'app-entry-preservation.spec.ts', 'mobile-navigation.spec.ts',
        'orbital-atlas.spec.ts', 'atlas-zoom.spec.ts',
      ],
      use: { viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'touch',
      testMatch: ['atlas-zoom.spec.ts'],
      use: { viewport: { width: 393, height: 744 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
    },
  ],
});
