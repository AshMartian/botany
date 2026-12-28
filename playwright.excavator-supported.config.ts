import { defineConfig } from '@playwright/test';
import base from './playwright.excavator.config';
export default defineConfig({
  ...base,
  testMatch: [
    'excavator-realism.spec.ts',
    'excavator-seams.spec.ts',
    'excavator-deep.spec.ts',
    'excavator-gravity.spec.ts',
  ],
});
