import base from './playwright.buildings.config';
export default {
  ...base,
  testMatch: ['manage-ux.spec.ts', 'manage-controls.spec.ts'],
  metadata: { uiAudit: true },
  use: {
    ...base.use,
    actionTimeout: 30_000,
    launchOptions: {
      ...base.use?.launchOptions,
      args: base.use?.launchOptions?.args?.map((arg) =>
        process.platform === 'linux' && arg === '--use-angle=gl' ? '--use-angle=gl-egl' : arg
      ),
    },
  },
  outputDir: 'test-results/manage-ux',
};
