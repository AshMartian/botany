import { defineConfig } from '@playwright/test';
import buildings from './playwright.buildings.config';

const placement = [
  'drone-overview.spec.ts',
  'menu-orbit.spec.ts',
  'placement-recovery.spec.ts',
  'placement-rotation.spec.ts',
];

// Reuse the isolated building QA host. HUD and inspector fixtures resize themselves.
export default defineConfig({
  ...buildings,
  // The headless Linux host needs EGL to avoid silently falling back to software GL.
  use: {
    ...buildings.use,
    launchOptions: {
      ...buildings.use?.launchOptions,
      args: buildings.use?.launchOptions?.args?.map((arg) =>
        process.platform === 'linux' && arg === '--use-angle=gl' ? '--use-angle=gl-egl' : arg
      ),
    },
  },
  metadata: { uiAudit: true },
  outputDir: 'test-results/ui-audit',
  projects: [
    {
      name: 'build-loop',
      testMatch: 'construction-loop.spec.ts',
      use: { viewport: { width: 1280, height: 820 } },
    },
    {
      name: 'build-loop-touch',
      testMatch: 'construction-loop.spec.ts',
      use: { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } },
    },
    { name: 'hud', testMatch: 'compact-mobile-hud.spec.ts' },
    { name: 'inspector', testMatch: 'building-inspector.spec.ts' },
    { name: 'collection', testMatch: 'terr-c-groups.spec.ts', use: { hasTouch: false } },
    {
      name: 'collection-touch',
      testMatch: 'terr-c-groups.spec.ts',
      use: { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } },
    },
    { name: 'powerpack', testMatch: 'powerpack.spec.ts' },
    { name: 'catalog', testMatch: 'building-journey.spec.ts' },
    { name: 'placement', testMatch: placement },
    {
      name: 'placement-touch',
      testMatch: placement,
      use: { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } },
    },
  ],
});
