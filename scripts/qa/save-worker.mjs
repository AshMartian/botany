// node scripts/qa/save-worker.mjs — isolated production module worker, no game profile.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from '@playwright/test';
import { build } from 'vite';

async function run() {
  const { output } = await build({
    configFile: 'vite.app.config.ts',
    logLevel: 'warn',
    publicDir: false,
    build: {
      write: false,
      rollupOptions: {
        input: 'scripts/qa/save-worker-entry.ts',
        preserveEntrySignatures: 'strict',
      },
    },
  });
  const worker = output.find((file) => file.fileName.includes('save.worker-'));
  const entry = output.find((file) => file.isEntry);
  assert(worker && entry);
  const server = createServer((req, res) => {
    if (req.url === '/') return res.end('<title>Worker save diagnostics</title>');
    const asset = output.find((file) => '/' + file.fileName === req.url);
    if (!asset) return res.writeHead(404).end();
    res.setHeader('Content-Type', 'text/javascript');
    res.end(asset.code ?? asset.source);
  });
  let browser;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(origin);
    const result = await page.evaluate(
      async ({ entry, worker }) => {
        const {
          createSaveClient,
          SaveClient,
          chunks,
          SnapshotReader,
          registerPoint,
          newProduction,
          unitFor,
        } = await import(entry);
        const schema = { name: 'save-probe', version: 1, stores: { data: {} }, jsonStore: 'data' };
        const client = createSaveClient();
        const db = client.database(schema);
        await db.saveJSON('warm', 1);
        const production = newProduction();
        const base = { x: 0, y: 0, z: 0 };
        unitFor(production, 'rig').quarryPlan = {
          version: 1,
          id: 'test-quarry',
          frame: 'raster',
          base,
          surfaceY: 0,
          yaw: 0,
          stageDepth: 6,
          registration: registerPoint('test', base, 'raster', 0),
          opening: [
            { x: -7, z: 3 },
            { x: 7, z: 3 },
            { x: 7, z: 23 },
            { x: -7, z: 23 },
          ],
        };
        unitFor(production, 'mill').residue = {
          iron: 80000,
          silicon: 503000,
          aluminium: 288800,
          lithium: 135,
        };
        await db.put('data', production, 'production', 'production');
        const measurements = [];
        // Instrument the actual client calls without modifying production paths.
        const generator = Object.getPrototypeOf(chunks(null));
        const next = generator.next,
          append = SnapshotReader.prototype.append;
        let steps, reads;
        generator.next = function (...args) {
          const start = performance.now();
          const result = next.apply(this, args);
          steps?.push(performance.now() - start);
          return result;
        };
        SnapshotReader.prototype.append = function (...args) {
          const start = performance.now();
          const result = append.apply(this, args);
          reads?.push(performance.now() - start);
          return result;
        };
        async function measure(name, work) {
          const gaps = [],
            tasks = [];
          let last, frame;
          const tick = (time) => {
            if (last !== undefined) gaps.push(time - last);
            last = time;
            frame = requestAnimationFrame(tick);
          };
          await new Promise((resolve) =>
            requestAnimationFrame((time) => {
              tick(time);
              resolve();
            })
          );
          const observer = new PerformanceObserver((list) =>
            tasks.push(...list.getEntries().map((t) => t.duration))
          );
          observer.observe({ type: 'longtask' });
          steps = [];
          reads = [];
          const start = performance.now();
          const value = await work();
          const duration = performance.now() - start;
          const frames = gaps.length;
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          );
          cancelAnimationFrame(frame);
          observer.disconnect();
          const stats = (times) => {
            const ordered = times.slice().sort((a, b) => a - b);
            return {
              count: times.length,
              max: ordered.at(-1),
              slowestPacket: times.indexOf(ordered.at(-1)),
              p99: ordered[Math.floor(ordered.length * 0.99)],
            };
          };
          measurements.push({
            name,
            duration,
            frames,
            maxFrameMs: Math.max(...gaps),
            longTasks: tasks,
            generatorMs: stats(steps),
            readerMs: stats(reads),
          });
          steps = reads = undefined;
          return value;
        }
        const count = 500000;
        // Construction and JSON fixture generation are outside the measured operations.
        let plain = Object.fromEntries(
          Array.from({ length: count }, (_, i) => ['receipt:' + i, { done: true, quantity: i }])
        );
        const json = JSON.stringify(plain);
        await measure('plain-500k-write', () => db.saveJSON('wide', plain));
        plain = null;
        await db.importJSON('wide', json);
        const owned = await measure('owned-500k-read', () => db.readJSON('wide'));
        delete owned['receipt:4'];
        owned['receipt:2'].quantity = 12;
        owned.added = { done: true, quantity: 10 };
        await measure('owned-500k-write', () => db.saveJSON('wide', owned));
        const grid = new Float32Array(2 ** 21).fill(4.5);
        const samples = Array.from({ length: 100000 }, (_, i) => ({ height: i, visible: true }));
        await measure('array-buffer-write', () => db.put('data', { grid, samples }, 'terrain'));
        const terrain = await measure('array-buffer-read', () => db.get('data', 'terrain'));
        const intact =
          grid.byteLength === 2 ** 23 &&
          terrain.grid.at(-1) === 4.5 &&
          terrain.samples.at(-1).height === 99999;
        generator.next = next;
        SnapshotReader.prototype.append = append;
        const peer = createSaveClient();
        const increment = (c) =>
          c.database(schema).transaction(async (tx) => {
            const n = (await tx.readJSON('counter')) ?? 0;
            await new Promise((resolve) => setTimeout(resolve, 30));
            await tx.saveJSON('counter', n + 1);
          });
        await Promise.all([increment(client), increment(peer)]);
        peer.close();
        const failures = [];
        for (const fault of ['kill-before-commit', 'lost-after-commit']) {
          const port = new Worker(worker, { type: 'module' });
          const c = new SaveClient(port, 1000);
          const d = c.database(schema);
          let injected = false;
          if (fault === 'lost-after-commit') {
            const deliver = port.onmessage;
            port.onmessage = (event) => {
              if (event.data.chunk?.tokens.some((t) => t[0] === 'value' && t[2] === 'committed')) {
                injected = true;
                return;
              }
              deliver.call(port, event);
            };
          }
          const pending = d.transaction(async (tx) => {
            await tx.saveJSON(fault, 1);
            if (fault === 'kill-before-commit') {
              port.terminate();
              injected = true;
            }
          });
          const stale = d.saveJSON(fault, 2);
          const states = (await Promise.allSettled([pending, stale, c.flush()])).map(
            (r) => r.status
          );
          failures.push({ fault, injected, states, stored: (await db.readJSON(fault)) ?? null });
          c.close();
        }
        client.close();
        return { measurements, intact, failures };
      },
      { entry: '/' + entry.fileName, worker: '/' + worker.fileName }
    );
    await page.reload();
    result.reloaded = await page.evaluate(async (entry) => {
      const { createSaveClient } = await import(entry);
      const c = createSaveClient();
      const db = c.database({
        name: 'save-probe',
        version: 1,
        stores: { data: {} },
        jsonStore: 'data',
      });
      const record = await db.readJSON('wide');
      const counter = await db.readJSON('counter');
      const { units } = await db.get('data', 'production', 'production');
      c.close();
      return {
        counter,
        quarry: units.rig.quarryPlan,
        residue: units.mill.residue,
        wide:
          record['receipt:2'].quantity === 12 &&
          !('receipt:4' in record) &&
          record.added.quantity === 10 &&
          record['receipt:499999'].quantity === 499999,
      };
    }, '/' + entry.fileName);
    // Set this fresh profile's quota before the first open. Chromium can
    // cache available bytes on an already-written origin.
    const quotaPage = await browser.newPage();
    await quotaPage.goto(origin);
    const cdp = await quotaPage.context().newCDPSession(quotaPage);
    await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 524288 });
    result.quota = await quotaPage.evaluate(async (entry) => {
      const { createSaveClient } = await import(entry);
      const c = createSaveClient();
      const db = c.database({
        name: 'save-probe',
        version: 1,
        stores: { data: {} },
        jsonStore: 'data',
      });
      await db.saveJSON('warm', 1);
      const large = new Uint8Array(4 * 1024 * 1024);
      for (let offset = 0; offset < large.length; offset += 65536)
        crypto.getRandomValues(large.subarray(offset, offset + 65536));
      const write = db.transaction(async (tx) => {
        await tx.saveJSON('warm', 2);
        await tx.objectStore('data').put(large, 'over-quota');
      });
      const errors = (await Promise.allSettled([write, c.flush()])).map((r) => r.reason?.name);
      const warm = await db.readJSON('warm');
      c.close();
      return { errors, warm };
    }, '/' + entry.fileName);
    console.log(
      JSON.stringify({ browser: browser.version(), worker: worker.fileName, ...result }, null, 2)
    );
    assert(result.intact && result.reloaded.wide && result.reloaded.counter === 2);
    assert.equal(result.reloaded.quarry.stageDepth, 6);
    assert.deepEqual(result.reloaded.residue, {
      iron: 80000,
      silicon: 503000,
      aluminium: 288800,
      lithium: 135,
    });
    assert.deepEqual(result.quota, {
      errors: ['QuotaExceededError', 'QuotaExceededError'],
      warm: 1,
    });
    for (const [i, f] of result.failures.entries()) {
      assert(f.injected && f.states.every((s) => s === 'rejected'));
      assert.equal(f.stored, i === 0 ? null : 1);
    }
    for (const measurement of result.measurements)
      assert(measurement.frames >= 2, measurement.name);
  } finally {
    await browser?.close();
    server.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
