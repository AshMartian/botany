import { defineConfig } from '@playwright/test';

const baseURL = process.env.GUIDANCE_QA_URL;
if (!baseURL) throw new Error('GUIDANCE_QA_URL must name the frozen, already-served candidate. This suite never starts a source server.');
const layouts = [
  { name: 'desktop', viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false },
  { name: 'tablet', viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true },
  { name: 'phone', viewport: { width: 393, height: 744 }, hasTouch: true, isMobile: true },
  { name: 'compact', viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true },
  { name: 'landscape', viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true },
];
export default defineConfig({
  testDir: '../../../tests/e2e', testMatch: 'guidance-hud.spec.ts',
  timeout: 180_000, expect: { timeout: 30_000 }, workers: 1, fullyParallel: false,
  outputDir: process.env.GUIDANCE_QA_OUTPUT || '../../../test-results/guidance/production',
  reporter: [['line'], ['json', { outputFile: `${process.env.GUIDANCE_QA_OUTPUT || 'test-results/guidance/production'}/report.json` }]],
  use: {
    headless: false,
    baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'retain-on-failure',
    launchOptions: {
      executablePath: process.env.SYSTEM_CHROMIUM || '/usr/bin/chromium-browser',
      args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl', '--enable-webgl', '--ignore-gpu-blocklist'],
    },
  },
  projects: layouts.map(({ name, ...use }) => ({ name, use, grep: name === 'desktop' || name === 'phone' ? /@hud|@map/ : /@hud/ })),
});
