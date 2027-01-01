import { defineConfig } from '@playwright/test';
import buildings from './playwright.ui-audit.config';
export default defineConfig({
  ...buildings,
  testMatch: 'gamepad-controls.spec.ts',
  projects: [{ name: 'gamepad', testMatch: 'gamepad-controls.spec.ts' }],
  outputDir: 'test-results/gamepad-controls',
  use: { ...buildings.use, trace: 'retain-on-failure', video: 'retain-on-failure' },
});
