import { defineConfig } from '@playwright/test';
import buildings from './playwright.ui-audit.config';
export default defineConfig({
  ...buildings,
  testMatch: [
    'gamepad-controls.spec.ts',
    'indicator-controls.spec.ts',
    'input-binding-hints.spec.ts',
  ],
  projects: [
    { name: 'gamepad', testMatch: 'gamepad-controls.spec.ts' },
    { name: 'bindings', testMatch: 'input-binding-hints.spec.ts' },
    { name: 'machine-gamepad', testMatch: 'indicator-controls.spec.ts', grep: /inspect a pole/ },
  ],
  outputDir: 'test-results/gamepad-controls',
  use: { ...buildings.use, trace: 'on', video: 'on' },
});
