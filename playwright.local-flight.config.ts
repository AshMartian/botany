import { defineConfig } from '@playwright/test';
import shared from './playwright.shared-colony.config';

export default defineConfig({
  ...shared,
  timeout: 540_000,
  use: { ...shared.use, navigationTimeout: 300_000, trace: 'off', video: 'off' },
  testMatch: 'local-flight.spec.mjs',
  projects: [
    { name: 'desktop', metadata: { uiAudit: true, localFlight: true } },
    {
      name: 'touch',
      metadata: { uiAudit: true, localFlight: true },
      use: { hasTouch: true, viewport: { width: 390, height: 844 } },
    },
  ],
});
