import { chromium } from 'playwright';
import fs from 'node:fs';
// Usage: node scripts/qa/survey-overlay-profile.mjs <label> <loopback Vite URL or Ashbox URL> [--check]
// Prepared scanner and synthetic dense survey in a disposable context. Measures CPU
// callback duration and work. Frame intervals and IDB call sites are contextual only.
async function main() {
  const [name, url, check] = process.argv.slice(2);
  if (
    !/^[a-zA-Z0-9_-]+$/.test(name ?? '') ||
    !url ||
    !['localhost', '127.0.0.1', 'ashbox.tailb01c12.ts.net'].includes(new URL(url).hostname)
  )
    throw Error('Expected run label and local or Ashbox URL.');
  const dir = '.benchmark-work/survey-profile/' + name;
  fs.mkdirSync(dir, { recursive: true });
  const base = dir + '/survey';
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--use-gl=angle',
      '--use-angle=gl-egl',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
    ],
  });

  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
  page.setDefaultTimeout(90000);
  await page.addInitScript(() => {
    localStorage.setItem(
      'terraform-personal-starship-v1',
      JSON.stringify({ version: 1, arrivalSeen: true })
    );
    const t = (window.stats = {
      frames: [],
      render: [],
      writes: [],
      timers: [],
      long: [],
      layers: [],
      samples: 0,
    });
    const now = () => performance.now();
    const old = window.setInterval;
    window.setInterval = function (f, ms, ...a) {
      if (typeof f !== 'function' || ms !== 1000) return old(f, ms, ...a);

      return old(
        function (...args) {
          const start = now(),
            n = t.samples;
          t.survey = false;
          try {
            return f.apply(this, args);
          } finally {
            t.timers.push([start, now() - start, t.samples - n, t.survey]);
          }
        },
        ms,
        ...a
      );
    };
    for (const op of ['put', 'add']) {
      const orig = IDBObjectStore.prototype[op];
      IDBObjectStore.prototype[op] = function (...args) {
        const start = now();
        const v = orig.apply(this, args);
        t.writes.push([start, now() - start, this.name]);
        return v;
      };
    }
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) t.long.push([e.startTime, e.duration]);
    }).observe({ entryTypes: ['longtask'] });
    let last = now();
    function measure() {
      const n = now();
      t.frames.push([n, n - last]);
      last = n;
      requestAnimationFrame(measure);
    }
    requestAnimationFrame(measure);
  });
  const shot = async (tag) => page.screenshot({ path: base + '-' + tag + '.jpg', quality: 70 });
  try {
    const info = await page.request.get(new URL('/build-info.json', url).href);
    console.log(
      'Browser',
      browser.version(),
      'URL',
      url,
      'Build',
      await info.json().catch(() => 'Vite source')
    );
    await page.goto(url + '/?quality=low');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(
      () =>
        window.scene?.activeCamera &&
        window.terrainManager &&
        document.querySelector('#app').__vue_app__?.config.globalProperties?.$pinia
    );
    await page.waitForFunction(
      () =>
        document
          .querySelector('#app')
          .__vue_app__.config.globalProperties.$pinia._s.get('inventory')?.currentPlayerId
    );
    await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
    console.log(
      'loaded',
      await page.evaluate(async () => {
        const stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s;
        const inv = stores.get('inventory');
        const s = window.scene;
        const m = window.terrainManager;
        const fn = m.sampleHeightAtEngine;
        m.sampleHeightAtEngine = function (...args) {
          window.stats.samples++;
          return fn.apply(this, args);
        };
        let start = 0;
        s.onBeforeRenderObservable.add(() => {
          start = performance.now();
        });
        s.onAfterRenderObservable.add(() =>
          window.stats.render.push([start, performance.now() - start])
        );
        await inv.addItem(inv.currentPlayerId, inv.createItemFromId('scanner'));
        await inv.equipItem(inv.currentPlayerId, inv.getItemById('scanner').stackId);
        return s.getEngine().getGlInfo();
      })
    );
    const scan = page.getByRole('button', { name: 'Scan', exact: true });
    await scan.click();
    await page.waitForFunction(
      () =>
        window.scene.meshes.filter((m) => m.name.startsWith('Surveyed ') && m.isVisible).length ===
        2
    );
    await page.keyboard.press('Digit0');
    await page.waitForTimeout(400);
    await page.keyboard.press('n');
    await page.waitForFunction(
      () =>
        document.querySelector('.world[data-camera="drone"]') &&
        window.scene.meshes.filter((m) => m.name.startsWith('Surveyed ') && m.isVisible).length ===
          2
    );
    await page.waitForTimeout(2000);
    await shot('drone');
    console.log(
      'layers',
      await page.evaluate(async () => {
        for (const m of window.scene.meshes.filter((m) => m.name.startsWith('Surveyed '))) {
          // A heat uniform is sent once per layer update even when no buffers change.
          const heat = m.material.setFloat;
          m.material.setFloat = function (...args) {
            if (args[0] === 'heat') window.stats.survey = true;
            return heat.apply(this, args);
          };
          for (const op of ['setVerticesData', 'updateVerticesData', 'setIndices']) {
            const fn = m[op];
            m[op] = function (...args) {
              window.stats.layers.push([
                performance.now(),
                m.name,
                op,
                op === 'setIndices' ? 'indices' : args[0],
              ]);
              return fn.apply(this, args);
            };
          }
        }
        return window.scene.meshes
          .filter((m) => m.name.startsWith('Surveyed '))
          .map((m) => [m.name, m.getTotalVertices(), m.getTotalIndices()]);
      })
    );
    for (const name of ['steady', 'orbit', 'dense']) {
      if (name === 'dense') {
        await page.evaluate(async () => {
          const stores =
            document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s;
          const prod = stores.get('production');
          if (
            !(await prod.transact(({ production }) => {
              const signals = production.surveyEquipment.waterSignals;
              const origin = Object.values(signals)[0],
                [col, row] = origin.key.split(',').map(Number);
              for (let x = -20; x <= 20; x++)
                for (let z = -20; z <= 20; z++) {
                  const key = col + x + ',' + (row + z);
                  signals[origin.frame + '/' + key] = {
                    ...origin,
                    key,
                    x: origin.x + x * 12,
                    z: origin.z + z * 12,
                  };
                }
              return 'Prepared';
            }))
          )
            throw Error(prod.message);
        });
        await page.waitForTimeout(1600);
        await page.waitForFunction(
          () => window.scene.getMeshByName('Surveyed water cells')?.getTotalVertices() > 10000
        );
        await shot('dense');
      }
      const start = await page.evaluate(() => performance.now());
      if (name === 'orbit') {
        await page.mouse.move(545, 412);
        await page.mouse.down({ button: 'middle' });
        for (let i = 0; i < 130; i++) {
          await page.mouse.move(545 + Math.sin(i / 18) * 205, 412 + Math.sin(i / 37) * 52);
          await page.waitForTimeout(22);
        }
        await page.mouse.up({ button: 'middle' });
      } else await page.waitForTimeout(6500);
      const data = await page.evaluate(
        (start) =>
          Object.fromEntries(
            Object.entries(window.stats).map(([key, v]) => [
              key,
              Array.isArray(v) ? v.filter((x) => x[0] >= start) : v,
            ])
          ),
        start
      );
      fs.writeFileSync(base + '-' + name + '.json', JSON.stringify(data));
      const pct = (x) => {
        const arr = x.map((a) => a[1]).sort((a, b) => a - b);
        return [
          arr.length,
          ...[0.5, 0.95, 1].map(
            (q) => +(arr[Math.max(0, Math.ceil(q * arr.length) - 1)] || 0).toFixed(3)
          ),
        ];
      };
      const ticks = data.timers.filter((t) => t[3]);
      const samples = ticks.map((t) => t[2]);
      console.log(name, '[count,p50,p95,max]', {
        frames: pct(data.frames),
        render: pct(data.render),
        writes: pct(data.writes),
        long: pct(data.long),
        overlay: pct(ticks),
        samples,
        buffers: data.layers.length,
      });
      if (
        name === 'dense' &&
        check === '--check' &&
        (ticks.length < 4 || Math.max(...samples) > 32 || data.layers.length)
      )
        throw Error('Dense stationary contours must stay draped without vertex or index uploads.');
    }
    await shot('orbit');
  } catch (e) {
    process.exitCode = 1;
    console.error(e);
    await shot('error');
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
