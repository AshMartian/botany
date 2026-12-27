import { defineConfig } from '@playwright/test';
import base from './playwright.automation-ux.config';
export default defineConfig({
  ...base,
  testMatch: ['storage-construction-ui.spec.ts'],
  outputDir: 'test-results/storage-construction-ui',
  timeout: 180000,
  projects: [{ name: 'desktop', use: { viewport: { width: 1280, height: 800 } } }],
});
