#!/usr/bin/env node
// Supplemental fixed-input map diagnostic; not a calibrated benchmark or an iPad emulator.
import path from 'node:path';
import { chromium } from '@playwright/test';
import { writeFile, mkdir } from 'node:fs/promises';
import { serveBuild } from './bench/server.mjs';
import {
  HARDWARE_FLAGS,
  executablePath,
  fixtureAssets,
  initializeContext,
} from './bench/browser.mjs';
import { PROFILES, summarize } from './bench/protocol.mjs';
import { setupScenario } from './bench/scenarios.mjs';
async function main() {
  const [build, output, rate = '4.2'] = process.argv.slice(2);
  if (!build || !output || build === '--help') {
    console.log('Usage: node scripts/profile-map-zoom.mjs BUILD_DIR OUTPUT_STEM [CPU_RATE=4.2]');
    console.log(
      'Fresh owned starter fixture; Low,393x647,DPR3,touch5; fixed wheel/pinch sequence. CPU_PROFILE=1 adds intrusive CDP sampling. This fixed CPU rate is diagnostic, not calibrated to a device.'
    );
    process.exit(build === '--help' ? 0 : 2);
  }
  const cpuRate = Number(rate);
  if (!Number.isFinite(cpuRate) || cpuRate < 1 || cpuRate > 20)
    throw Error('CPU_RATE must be 1..20');
  await mkdir(path.dirname(path.resolve(output)), { recursive: true });
  const server = await serveBuild(build);
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: await executablePath(),
      args: HARDWARE_FLAGS,
    });
    const { context, page, cdp, errors } = await initializeContext(
      browser,
      PROFILES['mobile-mid'],
      {
        seed: 42,
        url: server.url,
        assets: await fixtureAssets(),
      }
    );
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
    await setupScenario(page, {
      scenarioId: 'starter',
      seed: 42,
      url: server.url,
      quality: 'low',
      isolatedContext: true,
    });
    await page.keyboard.press('m');
    await page.waitForTimeout(1000);
    await cdp.send('Performance.enable');
    if (process.env.CPU_PROFILE === '1') {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.start');
    }
    const before = await cdp.send('Performance.getMetrics');
    await page.evaluate(() => {
      window.mapProbe = { tasks: [], frames: [], draws: [], wheel: [], running: true };
      const p = window.mapProbe;
      const old = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas.closest('.surface-survey')) p.draws.push(performance.now());
        return old.apply(this, args);
      };
      new PerformanceObserver((list) =>
        p.tasks.push(...list.getEntries().map((e) => ({ time: e.startTime, duration: e.duration })))
      ).observe({ type: 'longtask' });
      let prev;
      const tick = (t) => {
        if (prev) p.frames.push(t - prev);
        prev = t;
        if (p.running) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const globe = await page.locator('.planet-canvas').boundingBox();
    await page.mouse.move(globe.x + globe.width / 2, globe.y + globe.height / 2);
    for (
      let i = 0;
      i < 30 && (await page.locator('.orbital-map').getAttribute('data-view')) === 'planet';
      i++
    ) {
      await page.mouse.wheel(0, -200);
      await page.waitForTimeout(100);
    }
    await page.waitForTimeout(700);
    const canvas = page.locator('.surface-survey canvas');
    await canvas.waitFor();
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // Burst wheel input, then exercise real two-finger zoom at browser dispatch cadence.
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -80);
      await page.waitForTimeout(16);
    }
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    for (let j = 0; j < 3; j++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [
          { x: x - 30, y, id: 1 },
          { x: x + 30, y, id: 2 },
        ],
      });
      for (let d = 32; d <= 90; d += 2)
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [
            { x: x - d, y, id: 1 },
            { x: x + d, y, id: 2 },
          ],
        });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await page.waitForTimeout(1200);
    const profile =
      process.env.CPU_PROFILE === '1' ? (await cdp.send('Profiler.stop')).profile : null;
    const after = await cdp.send('Performance.getMetrics');
    const capture = await page.evaluate(() => {
      window.mapProbe.running = false;
      return {
        ...window.mapProbe,
        span: document.querySelector('.surface-survey')?.dataset.detailSpan,
      };
    });
    const prior = Object.fromEntries(before.metrics.map((x) => [x.name, x.value]));
    const metrics = Object.fromEntries(
      after.metrics
        .filter((x) => /Duration|HeapUsedSize/.test(x.name))
        .map((x) => [x.name, x.value - (prior[x.name] ?? 0)])
    );
    const report = {
      build,
      cpuRate,
      calibrated: false,
      measurement: 'Supplemental Chromium host replay; not actual iPad/Safari/GPU performance.',
      errors,
      metrics,
      frameMs: summarize(capture.frames),
      draws: capture.draws.length,
      longTasks: capture.tasks.length,
      longTaskMs: summarize(capture.tasks.map((x) => x.duration)),
      capture,
    };
    await writeFile(output + '.json', JSON.stringify(report, null, 2), { flag: 'wx' });
    if (profile) await writeFile(output + '.cpuprofile', JSON.stringify(profile), { flag: 'wx' });
    console.log(JSON.stringify({ ...report, capture: undefined }, null, 2));
    await context.close();
  } finally {
    await browser?.close();
    await server.close();
  }
}
main().catch((error) => {
  console.error(error.stack ?? error);
  process.exitCode = 1;
});
