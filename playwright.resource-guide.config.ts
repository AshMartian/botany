import base from './playwright.catalog-primitives.config';
import { defineConfig } from '@playwright/test';
export default defineConfig({
  ...base,
  testMatch: 'resource-recipe-guide.spec.ts',
  outputDir: 'test-results/resource-recipe-guide',
});
