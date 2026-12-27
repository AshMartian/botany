#!/usr/bin/env node
/**
 * Standardized Item & Structure Icon Generator
 *
 * Renders consistent 512x512 studio icons on a pure #000000 black background
 * directly from real in-game GLB prefabs, ProceduralBuildingBuilder structures,
 * and 3D PBR studio models defined in src/models/inventory/ItemIconRegistry.ts.
 *
 * Usage:
 *   npm run icons:generate
 *   npm run icons:generate -- --force
 *   npm run icons:generate -- --only=wind_turbine,power_core
 */
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const ROOT_DIR = process.cwd();
const OUTPUT_DIR = path.join(ROOT_DIR, 'public/resources/graphics/textures/items');

function parseArgs(argv) {
  let force = false;
  let only = null;
  for (const arg of argv) {
    if (arg === '--force') {
      force = true;
    } else if (arg.startsWith('--only=')) {
      only = new Set(
        arg
          .slice('--only='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
    }
  }
  return { force, only };
}

function resolveChromiumPath() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function main() {
  const { force, only } = parseArgs(process.argv.slice(2));
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const server = await createServer({
    root: ROOT_DIR,
    server: { port: 4179, strictPort: false, host: '127.0.0.1' },
    logLevel: 'error',
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 4179;
  const studioUrl = `http://127.0.0.1:${port}/icon-studio.html`;

  const executablePath = resolveChromiumPath();
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--use-gl=angle',
      '--use-angle=gl-egl',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
    ],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 512, height: 512 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    page.on('pageerror', (err) => {
      console.error('[icon-studio pageerror]', err.message);
    });

    await page.goto(studioUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__ICON_STUDIO__?.ready), null, {
      timeout: 20_000,
    });

    const specs = await page.evaluate(() => window.__ICON_STUDIO__.specs);
    let generatedCount = 0;
    let skippedCount = 0;

    for (const spec of specs) {
      if (only && !only.has(spec.fileStem)) {
        continue;
      }
      if (spec.source?.kind === 'handcrafted') {
        skippedCount += 1;
        continue;
      }

      const outPath = path.join(OUTPUT_DIR, `${spec.fileStem}.jpg`);
      if (fs.existsSync(outPath) && !force && !only) {
        skippedCount += 1;
        continue;
      }

      const result = await page.evaluate(
        (stem) => window.__ICON_STUDIO__.renderSpec(stem),
        spec.fileStem
      );
      if (!result.ok) {
        throw new Error(`Failed rendering icon "${spec.fileStem}": ${result.error}`);
      }

      await page.locator('#studio-canvas').screenshot({
        path: outPath,
        type: 'jpeg',
        quality: 92,
      });

      const stats = fs.statSync(outPath);
      console.log(`  ✓ ${spec.fileStem}.jpg (${Math.round(stats.size / 1024)} KB)`);
      generatedCount += 1;
    }

    console.log(
      `\nIcon Studio finished: ${generatedCount} generated, ${skippedCount} preserved/skipped.`
    );
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error('Icon generation failed:', err);
  process.exit(1);
});
