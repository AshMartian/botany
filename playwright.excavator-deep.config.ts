import { defineConfig } from '@playwright/test';
import base from './playwright.excavator.config';
export default defineConfig({
  ...base,
  testMatch: 'excavator-deep.spec.ts',
  projects: [base.projects![0]],
});
