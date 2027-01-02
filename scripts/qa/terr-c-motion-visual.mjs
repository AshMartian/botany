// ROOT is the sole gameplay QA owner. This is a declared synthetic rig fixture.
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { assertQaAdmission } from './host-resources.mjs';
import { temporaryViteCache } from './temporary-cache.mjs';
assertQaAdmission();

async function main() {
  const out = path.resolve(process.argv[2] ?? '/mnt/sammy/qa/terr-c-motion/visual-r1');
  const externalUrl = process.argv[3];
  await mkdir(path.dirname(out), { recursive: true });
  await mkdir(out); // Preserve earlier attempts; never overwrite a receipt or video.
  const errors = [],
    observations = [],
    checks = [];
  let server, browser, context, playback, contract;
  try {
    if (!externalUrl) {
      const root = process.cwd();
      server = await createServer({
        root,
        configFile: path.join(root, 'vite.app.config.ts'),
        logLevel: 'warn',
        cacheDir: temporaryViteCache(),
        optimizeDeps: { entries: [path.join(root, 'scripts/qa/terr-c-motion-scene.ts')] },
        server: { host: '127.0.0.1', port: 4398, strictPort: true, watch: null, hmr: false },
        plugins: [
          {
            name: 'terr-c-motion-fixture',
            configResolved(config) {
              config.server.watch = null;
            },
            configureServer(vite) {
              vite.middlewares.use('/terr-c-motion-lab', (_req, res) => {
                res.setHeader('Content-Type', 'text/html');
                res.end(
                  '<html><body style="margin:0;overflow:hidden"><canvas style="width:100vw;height:100vh;display:block"></canvas><script type="module" src="/scripts/qa/terr-c-motion-scene.ts"></script></body></html>'
                );
              });
            },
          },
        ],
      });
      await server.listen();
    }
    browser = await chromium.launch({
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? '/usr/bin/chromium-browser',
      headless: true,
      args: ['--no-sandbox', '--use-angle=gl-egl'],
    });
    context = await browser.newContext({
      viewport: { width: 1600, height: 900 },
      recordVideo: { dir: path.join(out, 'video'), size: { width: 1600, height: 900 } },
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => {
      errors.push(error.message);
      console.error('fixture-page-error', error.message);
    });
    await page.goto(externalUrl ?? 'http://127.0.0.1:4398/terr-c-motion-lab', {
      timeout: 120000,
      waitUntil: 'domcontentloaded',
    });
    await page.waitForFunction(() => !!window.terrCMotionLab, null, { timeout: 120000 });
    await page.evaluate(() => window.terrCMotionLab.ready());
    contract = await page.evaluate(() => window.terrCMotionLab.contract);
    // Compile the lazily built actual ore rig before judging mechanics; this does not test cold-load shader latency.
    await page.evaluate(async () => {
      window.terrCMotionLab.pose(17.1);
      await window.terrCMotionLab.ready();
      window.terrCMotionLab.pose(0);
      await window.terrCMotionLab.ready();
    });
    // Full-speed continuous 31.4 s; both cameras are simultaneous views of one scene.
    playback = await page.evaluate(() => window.terrCMotionLab.play());
    const shot = async (name, seconds, options = {}) => {
      const data = await page.evaluate(
        async ({ seconds, options }) => {
          window.terrCMotionLab.pose(seconds, options);
          await window.terrCMotionLab.ready();
          return window.terrCMotionLab.pose(seconds, options);
        },
        { seconds, options }
      );
      const png = await page.screenshot({ path: path.join(out, name + '.png') });
      const imageHealth = await page.evaluate(async (base64) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + base64;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = c.height = 8;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 8, 8);
        const pixels = ctx.getImageData(0, 0, 8, 8).data;
        let white = 0;
        for (let i = 0; i < pixels.length; i += 4)
          if (pixels[i] > 245 && pixels[i + 1] > 245 && pixels[i + 2] > 245) white++;
        return { whitePixels: white, samples: 64 };
      }, png.toString('base64'));
      observations.push({ name, ...data, imageHealth });
      if (imageHealth.whitePixels > 60) throw Error('Blank white capture: ' + name);
    };
    // Start offset.52: first contact is1.6s, loaded lift2.4s, pour4.4–5s.
    await shot('01-far-approach', 1.55, { yawDegrees: 0, diagnostics: false });
    await shot('02-cut-contact', 1.75);
    await shot('03-inward-curl', 2.25);
    await shot('04-loaded-lift', 2.65);
    await shot('05-bucket-pour', 4.7);
    await shot('06-stow-before-drill', 10.75);
    await shot('07-drill-deployed', 17.1);
    await shot('07a-drill-axis-withdrawal', 17.65);
    await shot('07b-cutter-withdrawn', 18.55);
    await shot('07c-carriage-fold', 19.65);
    await shot('07d-drill-docked', 20.2);
    await shot('08-arm-ready', 20.95);
    await shot('09-travel-stowed', 26.5);
    await shot('10-hopper-discharge', 29.5);
    await shot('11-empty-gate-secured', 31.4);
    await shot('12-paused-loaded-pose', 3, { paused: true });
    await shot('13-diagnostic-teeth-heel', 2, { diagnostics: true });
    await shot('14-yaw90-contact', 2, { yawDegrees: 90, diagnostics: true });
    await shot('15-yaw90-clean-view', 2, { diagnostics: false });
    const byName = (name) => observations.find((item) => item.name === name);
    const drill = byName('07-drill-deployed'),
      bucket = byName('08-arm-ready'),
      travel = byName('09-travel-stowed');
    const discharge = byName('10-hopper-discharge').hopper,
      secured = byName('11-empty-gate-secured').hopper;
    checks.push(
      {
        name: 'real-ore-hardware-is-deployed-below-ground',
        result:
          drill.oreRig.assembled &&
          drill.oreRig.parent?.endsWith('_ore_bearing') &&
          drill.oreRig.cutter[1] < -1
            ? 'pass'
            : 'fail',
      },
      {
        name: 'drill-handoff-completes',
        result:
          drill.tool.activeTool === 'drill' && drill.tool.toolStage === 'working' ? 'pass' : 'fail',
      },
      {
        name: 'bucket-handoff-completes-before-travel',
        result:
          bucket.tool.activeTool === 'bucket' && bucket.tool.toolStage === 'working'
            ? 'pass'
            : 'fail',
      },
      {
        name: 'travel-is-stowed-and-tracks-move',
        result:
          travel.tool.toolStage === 'travel' &&
          Math.abs(travel.root.yaw) > 0.05 &&
          (Math.abs(travel.tracks.leftTravel) > 0.001 ||
            Math.abs(travel.tracks.rightTravel) > 0.001)
            ? 'pass'
            : 'fail',
      },
      {
        name: 'hopper-discharge-is-visible',
        result:
          discharge && discharge.gate > 0.6 && discharge.visualAmount < 6 && discharge.pouring
            ? 'pass'
            : 'fail',
      },
      {
        name: 'hopper-gate-secures-after-transfer',
        result: secured && secured.amount === 0 && secured.gate < 0.01 ? 'pass' : 'fail',
      }
    );
    const fold = playback.samples.filter((s) => s.timeSeconds >= 10 && s.timeSeconds <= 13);
    const peakFoldSlew = Math.max(
      0,
      ...fold.slice(1).map((sample, i) => {
        const previous = fold[i],
          delta = sample.joints.turntableYaw - previous.joints.turntableYaw;
        return (
          Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) /
          (sample.timeSeconds - previous.timeSeconds)
        );
      })
    );
    checks.push({
      name: 'stow-turntable-slew-below-3.6-radians-per-second',
      result: peakFoldSlew < 3.6 ? 'pass' : 'fail',
      measuredRadiansPerSecond: peakFoldSlew,
    });
    const directionSamples = [];
    for (const yawDegrees of [0, 90]) {
      for (const reversed of [false, true]) {
        const series = [];
        for (let i = 0; i <= 20; i++) {
          const seconds = 1.62 + i * 0.035;
          series.push(
            await page.evaluate(
              ({ seconds, yawDegrees, reversed }) =>
                window.terrCMotionLab.pose(seconds, { yawDegrees, reversed, diagnostics: false }),
              { seconds, yawDegrees, reversed }
            )
          );
        }
        const first = series[0].teeth.pivotDistanceXZ,
          last = series.at(-1).teeth.pivotDistanceXZ;
        let projected = 0,
          pathLength = 0;
        for (let i = 1; i < series.length; i++) {
          const a = series[i - 1].teeth.centroid,
            b = series[i].teeth.centroid,
            m = series[i].teeth.mouthForwardWorld;
          projected += (b[0] - a[0]) * m[0] + (b[2] - a[2]) * m[2];
          pathLength += Math.hypot(b[0] - a[0], b[2] - a[2]);
        }
        const mouthMotionAlignment = projected / Math.max(1e-8, pathLength);
        const passed = reversed
          ? last - first > 0.05 && mouthMotionAlignment < 0
          : last - first < -0.05 && mouthMotionAlignment > 0;
        checks.push({
          name:
            (reversed ? 'reversed-negative-control-' : 'inward-production-stroke-') + yawDegrees,
          result: passed ? 'pass' : 'fail',
          radialTravelMetres: last - first,
          mouthMotionAlignment,
        });
        directionSamples.push({
          yawDegrees,
          reversed,
          radialTravelMetres: last - first,
          mouthMotionAlignment,
          expected: reversed ? 'outward negative control' : 'inward production anatomy',
          samples: series,
        });
      }
    }
    const stats = await page.evaluate(() => window.terrCMotionLab.stats());
    const result =
      errors.length || checks.some((check) => check.result === 'fail') ? 'fail' : 'captured';
    await writeFile(
      path.join(out, 'report.json'),
      JSON.stringify(
        {
          result,
          mode: contract.mode,
          contract,
          playback,
          observations,
          directionSamples,
          checks,
          stats,
          errors,
          acceptance:
            'Captured synthetic evidence awaiting independent visual judgment; not a normal-input gameplay or terrain-custody acceptance pass',
          shaderWarmup:
            'Actual ore rig deployed/rewound before continuous playback; no cold-load shader-latency claim',
          video:
            'Context video includes loading, then continuous full-speed dual-camera playback, then sampled poses; playback times are fixture simulation seconds, not video timestamps',
        },
        null,
        2
      )
    );
    if (errors.length) throw Error(errors.join('\n'));
    if (checks.some((check) => check.result === 'fail'))
      throw Error('Directional mechanical gate failed; inspect report.json and retained video');
    console.log(
      JSON.stringify(
        { result, out, samples: playback.samples.length, observations: observations.length },
        null,
        2
      )
    );
  } catch (error) {
    await writeFile(
      path.join(out, 'failure.json'),
      JSON.stringify(
        { result: 'fail', failure: String(error), contract, playback, observations, errors },
        null,
        2
      )
    );
    throw error;
  } finally {
    await context?.close(); // Finalize the owned video before returning.
    await browser?.close();
    await server?.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
