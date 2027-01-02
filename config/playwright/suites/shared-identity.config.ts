import { defineConfig } from '@playwright/test';
import shared from '../shared-colony.config';

export default defineConfig({
  ...shared,
  testDir: '../../../tests/e2e',
  testMatch: 'shared-identity.spec.ts',
  outputDir: '../../../test-results/shared-identity',
  projects: [{ name: 'shared-identity', metadata: { uiAudit: true, sharedIdentity: true } }],
  use: { ...shared.use, trace: 'off', video: 'on' },
});
