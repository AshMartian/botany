import { defineConfig } from '@playwright/test';
import base from './playwright.terrain-boundary.config';

export default defineConfig({
  ...base,
  use: { ...base.use, video: 'on', trace: 'retain-on-failure' },
  testMatch: ['auger-worker.spec.ts', 'volume-shovel.spec.ts', 'hybrid-held-shovel.spec.ts'],
  projects: [
    { name: 'balanced-desktop', use: { viewport: { width: 1280, height: 800 } } },
    {
      name: 'low-tablet',
      use: { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true },
    },
    {
      name: 'low-phone',
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
  ],
});
