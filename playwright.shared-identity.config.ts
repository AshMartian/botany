import { defineConfig } from '@playwright/test';
import shared from './playwright.shared-colony.config';

export default defineConfig({
  ...shared,
  testMatch: 'shared-identity.spec.ts',
  outputDir: 'test-results/shared-identity',
  projects: [{ name: 'shared-identity', metadata: { uiAudit: true, sharedIdentity: true } }],
  use: { ...shared.use, trace: 'off', video: 'off' },
});
