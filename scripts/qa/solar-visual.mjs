import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { temporaryViteCache } from './temporary-cache.mjs';
async function main() {
  const out = path.resolve(process.argv[2] || '/mnt/sammy/qa/solar-petals/visual-r1');
  await mkdir(path.dirname(out), { recursive: true });
  await mkdir(out); // Never replace an earlier visual attempt.
  const externalUrl = process.argv[3];
  const server = externalUrl
    ? undefined
    : await createServer({
        configFile: 'vite.app.config.ts',
        cacheDir: temporaryViteCache(),
        server: { host: '127.0.0.1', port: 4396, strictPort: true, watch: null, hmr: false },
        optimizeDeps: { entries: [path.resolve('scripts/qa/solar-scene.ts')] },
        plugins: [
          {
            name: 'solar-visual-fixture',
            configureServer(s) {
              s.middlewares.use('/solar-lab', (_req, res) => {
                res.setHeader('Content-Type', 'text/html');
                res.end(
                  '<html><body style="margin:0"><canvas style="width:100vw;height:100vh;display:block"></canvas><script type="module" src="/scripts/qa/solar-scene.ts"></script></body></html>'
                );
              });
            },
          },
        ],
      });
  let browser;
  const observations = [];
  const errors = [];
  try {
    await server?.listen();
    browser = await chromium.launch({
      executablePath: '/usr/bin/chromium-browser',
      headless: true,
      args: ['--no-sandbox', '--use-angle=gl-egl'],
    });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(externalUrl ?? 'http://127.0.0.1:4396/solar-lab', {
      timeout: 120000,
      waitUntil: 'domcontentloaded',
    });
    if (errors.length) throw Error(errors.join('\n'));
    await page.waitForFunction(() => window.solarLab, null, { timeout: 120000 });
    const shot = async (name, options = {}) => {
      const reading = await page.evaluate(
        ({ weather, seconds = 0, enabled = true, view, targetY }) => {
          const q = window.solarLab;
          if (targetY !== undefined) q.camera.target.y = targetY;
          if (view) {
            q.camera.alpha = view[0];
            q.camera.beta = view[1];
            q.camera.radius = view[2];
          }
          return q.pose({ ...q.day, ...weather }, enabled, seconds);
        },
        options
      );
      await page.evaluate(async () => {
        await window.solarLab.scene.whenReadyAsync();
      });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(out, name + '.png') });
      observations.push({ name, ...reading });
    };
    await shot('01-open-day');
    await shot('02-open-overhead', { view: [-Math.PI / 2, 0.05, 6] });
    await shot('03a-closing-quarter', {
      weather: { dust: 1 },
      seconds: 1.25,
      view: [-1.05, 1.05, 6],
    });
    await shot('03b-closing-half', { weather: { dust: 1 }, seconds: 1.25 });
    await shot('03c-closing-three-quarter', { weather: { dust: 1 }, seconds: 1.25 });
    await shot('04-storm-shelter', { weather: { dust: 1 }, seconds: 8 });
    await shot('05-closed-side', { weather: { dust: 1 }, view: [0, 1.4, 5] });
    await shot('06-night-cleaning', {
      weather: { up: -0.1, secondsToSunset: 1425 },
      seconds: 3,
      view: [-0.8, 0.8, 5],
    });
    await shot('07-opening-morning', { weather: { east: -0.6 }, seconds: 2.5 });
    await shot('08-track-west', { weather: { east: -0.6 }, seconds: 10 });
    await shot('09-parked', { enabled: false, seconds: 8 });
    await page.evaluate(() => window.solarLab.cutaway(true));
    await shot('10-cleaning-cutaway-start', {
      weather: { up: -0.1, secondsToSunset: 1431.9 },
      view: [-1.1, 1.4, 3],
      targetY: 2.55,
    });
    await shot('11-cleaning-cutaway-end', { weather: { up: -0.1, secondsToSunset: 1426 } });
    await page.evaluate(() => window.solarLab.cutaway(false));
    const manyArrays = await page.evaluate(() => window.solarLab.many());
    await page.screenshot({ path: path.join(out, '10-array-field.png') });
    await writeFile(
      path.join(out, 'report.json'),
      JSON.stringify(
        {
          mode: 'synthetic visual fixture; weather and time explicitly supplied to presentation, no colony simulation',
          observations,
          manyArrays,
          errors,
        },
        null,
        2
      )
    );
    if (errors.length) throw Error(errors.join('\n'));
    console.log(out);
  } catch (error) {
    await writeFile(
      path.join(out, 'report.json'),
      JSON.stringify({ result: 'fail', failure: String(error), errors, observations }, null, 2)
    );
    throw error;
  } finally {
    await browser?.close();
    await server?.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
