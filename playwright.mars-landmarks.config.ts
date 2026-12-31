import { defineConfig } from '@playwright/test';
import base from './playwright.live-map.config';
export default defineConfig({
  ...base,
  testMatch: 'mars-landmarks.spec.ts',
  projects: [
    { name: 'mouse', metadata: { uiAudit: true }, use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'touch',
      metadata: { uiAudit: true },
      use: {
        viewport: { width: 393, height: 744 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
});
