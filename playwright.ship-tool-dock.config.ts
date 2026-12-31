import { defineConfig } from '@playwright/test';
import base from './playwright.tool-layering.config';
export default defineConfig({
  ...base,
  // Cold Vite module loading on the shared checkout is setup, not an interaction budget.
  timeout: 240000,
  testMatch: 'ship-tool-dock.spec.ts',
  outputDir: '/dev/shm/tt-conveyor-publication/ship-tool-dock',
  projects: base.projects!.filter((p) => p.name !== 'webkit'),
  webServer: { ...base.webServer, timeout: 120000 },
});
