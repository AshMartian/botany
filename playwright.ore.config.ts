import { defineConfig } from '@playwright/test';
import base from './playwright.storage.config';
export default defineConfig({
  ...base,
  outputDir: 'test-results/ore',
  testMatch: ['ore-ux.spec.ts', 'world-prompt.spec.ts', 'essential-hud.spec.ts'],
  timeout: 180000,
});
