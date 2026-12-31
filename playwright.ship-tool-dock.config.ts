import { defineConfig } from '@playwright/test';
import base from './playwright.tool-layering.config';
const compiled = process.env.SHIP_FIXTURE_URL;
export default defineConfig({
  ...base,
  // Cold Vite module loading on the shared checkout is setup, not an interaction budget.
  timeout: 240000,
  testMatch: 'ship-tool-dock.spec.ts',
  use: {
    ...base.use,
    baseURL: compiled ?? base.use?.baseURL,
    launchOptions: {
      ...base.use?.launchOptions,
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? '/usr/bin/chromium-browser',
    },
  },
  outputDir: '/dev/shm/tt-conveyor-publication/ship-tool-dock',
  projects: base.projects!.filter((p) => p.name !== 'webkit'),
  webServer: compiled ? undefined : { ...base.webServer, timeout: 120000 },
});
