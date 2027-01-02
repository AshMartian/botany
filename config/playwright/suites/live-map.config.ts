import { defineConfig } from '@playwright/test';

const baseURL = process.env.LIVE_MAP_QA_URL;
if (!baseURL)
  throw new Error(
    'LIVE_MAP_QA_URL must identify a frozen, already-served build. No source server is started.'
  );
const outputDir = process.env.LIVE_MAP_QA_OUTPUT;
if (
  !outputDir ||
  ![
    '/mnt/sammy/code/.codex-terraform-qa-20261227/',
    '/mnt/sammy/code/.codex-map-cold-20261227/',
    '/home/ash/.codex/visualizations/2026/12/21/01a299b7-c263-76b3-9ba8-8293a8f9a589/map-validation-',
  ].some((root) => outputDir.startsWith(root))
)
  throw new Error('LIVE_MAP_QA_OUTPUT must explicitly name the external QA volume.');
export default defineConfig({
  testDir: '../../../tests/e2e',
  testMatch: ['live-map.spec.ts', 'live-map-excavation.spec.ts'],
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  outputDir,
  reporter: [['line'], ['json', { outputFile: `${outputDir}/report.json` }]],
  use: {
    headless: process.env.LIVE_MAP_HEADLESS === '1',
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    launchOptions: {
      executablePath: process.env.SYSTEM_CHROMIUM || '/usr/bin/chromium-browser',
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        `--use-angle=${process.env.LIVE_MAP_ANGLE || 'gl'}`,
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  // CDP CPU throttling is applied to the page by the test, not asserted to cover workers or GPU.
  projects: [
    {
      name: 'desktop-edit',
      grep: /@edit/,
      metadata: { uiAudit: true, pageCpuRate: 1, quality: 'balanced', finalStage: 'fine' },
      use: { viewport: { width: 1280, height: 800 }, hasTouch: false, trace: 'off' },
    },
    {
      name: 'desktop-native',
      grep: /@view|@recovery|@excavation/,
      metadata: { uiAudit: true, pageCpuRate: 1, quality: 'balanced', finalStage: 'fine' },
      use: { viewport: { width: 1280, height: 800 }, hasTouch: false },
    },
    {
      name: 'phone-native',
      grep: /@view|@recovery|@excavation/,
      metadata: { uiAudit: true, pageCpuRate: 1, quality: 'low', finalStage: 'native' },
      use: {
        viewport: { width: 393, height: 744 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: 'desktop-page-cpu4.2',
      grep: /@view|@recovery|@excavation/,
      metadata: { uiAudit: true, pageCpuRate: 4.2, quality: 'low', finalStage: 'native' },
      use: { viewport: { width: 1280, height: 800 }, hasTouch: false },
    },
    {
      name: 'phone-page-cpu4.2',
      grep: /@view|@recovery|@excavation/,
      metadata: { uiAudit: true, pageCpuRate: 4.2, quality: 'low', finalStage: 'native' },
      use: {
        viewport: { width: 393, height: 744 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
});
