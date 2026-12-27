import { defineConfig } from '@playwright/test';
import base from './playwright.automation-ux.config';
export default defineConfig({
  ...base,
  testMatch: ['placement-feedback.spec.ts'],
  outputDir: 'test-results/placement-feedback',
  timeout: 60000,
});
