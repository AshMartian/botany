#!/usr/bin/env node
// Compare a real Tauri release executable with the identical compiled web app.
// This is a cross-runtime diagnostic, not the calibrated Chromium regression suite.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdir, readFile, writeFile, mkdtemp, open, unlink } from 'node:fs/promises';
import { tmpdir, loadavg } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { serveBuild } from './server.mjs';
import { fixtureAssets } from './browser.mjs';
import { createFixturePlan, materializeFixture } from './scenarios.mjs';
import { summarize } from './protocol.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const options = {
  binary: '',
  driver: 'tauri-driver',
  webdriver: '',
  build: 'dist-app',
  output: 'benchmark-results/native-linux',
  repeats: 3,
  seconds: 15,
  warmup: 12,
  scenario: 'developed',
  qualities: 'low,high',
  dpr: 2,
  mode: 'compare',
  runtime: 'both',
};
for (const arg of process.argv.slice(2)) {
  const match = /^--([a-z]+)=(.+)$/.exec(arg);
  assert(
    match && match[1] in options,
    `Unknown argument: ${arg}; use --binary=PATH --driver=PATH --build=dist-app --output=DIR --repeats=3 --seconds=15 --warmup=12 --scenario=developed --qualities=low,high`
  );
  options[match[1]] = match[2];
}
for (const key of ['repeats', 'seconds', 'warmup']) {
  options[key] = Number(options[key]);
  assert(Number.isInteger(options[key]) && options[key] > 0, `${key} must be positive`);
}
assert(['compare', 'verify'].includes(options.mode), 'Use mode=compare or mode=verify');
assert(
  ['both', 'tauri', 'chromium'].includes(options.runtime),
  'Use runtime=both, tauri or chromium'
);
assert(
  options.mode !== 'compare' || options.runtime === 'both',
  'Performance comparison requires both runtimes'
);
options.dpr = Number(options.dpr);
assert(
  Number.isFinite(options.dpr) && options.dpr > 0 && options.dpr <= 4,
  'Invalid device pixel ratio'
);
assert(
  String(options.qualities)
    .split(',')
    .every((q) => ['low', 'balanced', 'high'].includes(q)),
  'Invalid quality preset'
);
assert(options.binary, 'Provide the actual release executable with --binary=PATH');
options.binary = path.resolve(options.binary);
const appImage = /\.appimage$/i.test(options.binary);
const output = path.resolve(options.output);
await mkdir(output, { recursive: true });
const assets = await fixtureAssets();
const fixtures = {
  raw: assets.buffers['terrain-v1.raw'].toString('base64'),
  image: assets.buffers['survey-v1.png'].toString('base64'),
};
const plan = createFixturePlan({ scenarioId: options.scenario, seed: 42 });
const sessionEnv = { ...process.env };
try {
  const env = execFileSync('systemctl', ['--user', 'show-environment'], { encoding: 'utf8' });
  for (const line of env.split('\n')) {
    const match = /^(DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)=(.*)$/.exec(line);
    if (match) sessionEnv[match[1]] = match[2];
  }
} catch {
  /* Use an explicitly supplied desktop environment. */
}
sessionEnv.GDK_BACKEND = 'x11';
if (appImage) sessionEnv.APPIMAGELAUNCHER_DISABLE = '1';
assert(
  sessionEnv.DISPLAY,
  'A real graphical display is required; do not silently use Xvfb/software rendering'
);

try {
  const active = execFileSync(
    'gdbus',
    [
      'call',
      '--session',
      '--dest',
      'org.gnome.ScreenSaver',
      '--object-path',
      '/org/gnome/ScreenSaver',
      '--method',
      'org.gnome.ScreenSaver.GetActive',
    ],
    { encoding: 'utf8', env: sessionEnv, stdio: ['ignore', 'pipe', 'ignore'] }
  );
  assert(
    options.mode === 'verify' || !active.includes('true'),
    'Desktop is locked: unlock Ashbox before measuring native animation frames.'
  );
} catch (error) {
  if (error.code === 'ERR_ASSERTION') throw error;
  // Other desktops need not implement GNOME ScreenSaver; frame validity is still checked.
}

async function port() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const value = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return value;
}
async function poll(fn, description, timeout = 120_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(300);
  }
  throw new Error(`Timed out: ${description}`);
}
async function nativePage(label) {
  const profile = await mkdtemp(path.join(tmpdir(), 'terraform-native-profile-'));
  const driverPort = await port();
  const nativePort = await port();
  const child = spawn(
    options.driver,
    [
      '--port',
      String(driverPort),
      '--native-port',
      String(nativePort),
      '--native-host',
      '127.0.0.1',
      ...(options.webdriver ? ['--native-driver', path.resolve(options.webdriver)] : []),
    ],
    {
      env: {
        ...sessionEnv,
        XDG_DATA_HOME: path.join(profile, 'data'),
        XDG_CONFIG_HOME: path.join(profile, 'config'),
        XDG_CACHE_HOME: path.join(profile, 'cache'),
      },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  let log = '';
  child.stdout.on('data', (x) => {
    log += x;
  });
  child.stderr.on('data', (x) => {
    log += x;
  });
  const base = `http://127.0.0.1:${driverPort}`;
  let id;
  const close = async () => {
    if (id)
      await fetch(`${base}/session/${id}`, {
        method: 'DELETE',
        signal: AbortSignal.timeout(3000),
      }).catch(() => {});
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      /* already closed */
    }
    await writeFile(path.join(output, `${label}-driver.log`), log);
  };
  try {
    await poll(
      () =>
        fetch(`${base}/status`)
          .then((r) => r.ok)
          .catch(() => false),
      'native driver startup',
      15_000
    );
    const response = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        capabilities: {
          alwaysMatch: {
            browserName: 'wry',
            'tauri:options': {
              application: options.binary,
              args: appImage ? ['--appimage-extract-and-run'] : [],
            },
          },
        },
      }),
    });
    const session = await response.json();
    assert(response.ok && session.value?.sessionId, JSON.stringify(session));
    id = session.value.sessionId;
    async function command(method, endpoint, body) {
      const response = await fetch(`${base}/session/${id}${endpoint}`, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body === undefined && method !== 'POST' ? {} : { body: JSON.stringify(body ?? {}) }),
        signal: AbortSignal.timeout(120_000),
      });
      const result = await response.json();
      assert(response.ok && !result.value?.error, JSON.stringify(result));
      return result.value;
    }
    await command('POST', '/timeouts', { script: 120_000, pageLoad: 120_000, implicit: 0 });
    const evaluate = (fn, arg) =>
      command('POST', '/execute/async', {
        script: `const done=arguments[arguments.length-1]; Promise.resolve((${fn.toString()})(arguments[0])).then(value=>done({ok:true,value}), error=>done({ok:false,error:String(error.stack||error)}));`,
        args: [arg ?? null],
      }).then((r) => {
        assert(r.ok, r.error);
        return r.value;
      });
    for (let i = 0; i < 2; i++) {
      const size = await evaluate(() => ({ width: innerWidth, height: innerHeight }));
      const rect = await command('GET', '/window/rect');
      await command('POST', '/window/rect', {
        width: rect.width + 1280 - size.width,
        height: rect.height + 720 - size.height,
      });
    }
    return {
      evaluate,
      activate: async () => {
        const handle = await command('GET', '/window');
        await command('POST', '/window', { handle });
      },
      goto: (url) => command('POST', '/url', { url }),
      reload: () => command('POST', '/refresh', {}),
      click: async (selector) => {
        const e = await command('POST', '/element', { using: 'css selector', value: selector });
        await command('POST', `/element/${e['element-6066-11e4-a52e-4f735466cecf']}/click`, {});
      },
      move: async (down) =>
        command('POST', '/actions', {
          actions: [
            {
              type: 'key',
              id: 'keyboard',
              actions: [{ type: down ? 'keyDown' : 'keyUp', value: 'w' }],
            },
          ],
        }),
      screenshot: async (file) => {
        const data = await evaluate(() => {
          const scene = window.scene;
          if (!scene) return null;
          scene.render();
          return scene.getEngine().getRenderingCanvas().toDataURL('image/png');
        });
        if (data) await writeFile(file, Buffer.from(data.split(',')[1], 'base64'));
      },
      pid: child.pid,
      profile,
      capabilities: session.value.capabilities,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
async function browserPage() {
  const server = await chromium.launchServer({
    headless: false,
    env: sessionEnv,
    args: [
      '--no-sandbox',
      '--use-gl=angle',
      '--use-angle=gl',
      '--enable-webgl',
      '--ozone-platform=x11',
    ],
  });
  const browser = await chromium.connect(server.wsEndpoint());
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: options.dpr,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await page.bringToFront();
  return {
    evaluate: (fn, arg) => page.evaluate(fn, arg),
    activate: async () => {
      await page.bringToFront();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await cdp.detach();
    },
    goto: (url) => page.goto(url, { waitUntil: 'domcontentloaded' }),
    reload: () => page.reload({ waitUntil: 'domcontentloaded' }),
    click: (selector) => page.locator(selector).first().click(),
    move: (down) => page.keyboard[down ? 'down' : 'up']('KeyW'),
    screenshot: (file) => page.screenshot({ path: file }),
    pid: server.process().pid,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
}

// Applied after bootstrap in both runtimes, before playing. Only fresh owned
// profiles are used. No real browser save is opened, cleared or seeded.
function prepare({ plan, fixtures, initial }) {
  if (initial && Object.keys(localStorage).length) throw new Error('Refusing a nonempty profile');
  let state = plan.seed;
  Math.random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const raw = Uint8Array.from(atob(fixtures.raw), (x) => x.charCodeAt(0));
  const original = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(
      typeof input === 'string' || input instanceof URL ? String(input) : input.url,
      location.href
    );
    if (url.hostname === 'ashmartian.com' && /^\/mars\/patch_\d+_\d+\.raw$/.test(url.pathname))
      return Promise.resolve(
        new Response(raw, { headers: { 'content-type': 'application/octet-stream' } })
      );
    return original(input, init);
  };
  const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...descriptor,
    set(value) {
      descriptor.set.call(
        this,
        /^https:\/\/ashmartian.com\/mars\/patch_.*_color\.jpg$/.test(value)
          ? `data:image/png;base64,${fixtures.image}`
          : value
      );
    },
  });
  window.__nativeBenchErrors = [];
  addEventListener('error', (e) => {
    if (e.message) window.__nativeBenchErrors.push(e.message);
  });
  addEventListener('unhandledrejection', (e) => window.__nativeBenchErrors.push(String(e.reason)));
  localStorage.setItem('terraform_together_player_id', plan.playerId);
  localStorage.setItem(
    'playerGlobalPosition',
    JSON.stringify({
      position: { x: plan.spawn.x / (144 * 128), z: plan.spawn.z / (72 * 128) },
      timestamp: '2026-12-22T00:00:00.000Z',
    })
  );
  localStorage.setItem('terraform-colony-v1', JSON.stringify(plan.colony));
  localStorage.setItem(
    'settings',
    JSON.stringify([
      { name: 'music', value: false },
      { name: 'sound', value: false },
      { name: 'dev_mode', value: false },
    ])
  );
}
async function seedFixture(fixture) {
  if (localStorage.getItem('terraform_together_player_id') !== fixture.playerId)
    throw new Error('Wrong fixture profile');
  for (const [database, store, values, keyed] of [
    ['game-buildings', 'placed-structures', fixture.buildings, true],
    ['game-inventory', 'player-inventories', fixture.inventory, false],
  ]) {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open(database);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(store))
          r.result.createObjectStore(store, keyed ? { keyPath: 'id' } : undefined);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      const table = tx.objectStore(store);
      table.clear();
      if (keyed) values.forEach((x) => table.put(x));
      else table.put(values, fixture.playerId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }
}
function state() {
  const scene = window.scene;
  const gl = scene?.getEngine()._gl;
  const ext = gl?.getExtension('WEBGL_debug_renderer_info');
  const game = window.__GAME_DEBUG__?.getState?.();
  return {
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    userAgent: navigator.userAgent,
    url: location.href,
    visible: !document.hidden,
    focused: document.hasFocus(),
    renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
    webgl: gl?.getParameter(gl.VERSION),
    ready: window.__GAME_PERF__?.getReadiness(),
    game,
    meshes: scene?.meshes.length,
    buffer: scene
      ? [scene.getEngine().getRenderWidth(), scene.getEngine().getRenderHeight()]
      : null,
    errors: window.__nativeBenchErrors || [],
  };
}
function startCapture() {
  const perf = window.__GAME_PERF__;
  perf.start();
  const sample = { frames: [], start: performance.now(), previous: -1, raf: 0 };
  window.__nativeBenchCapture = sample;
  const tick = () => {
    const frame = perf.getFrameSample();
    if (frame && frame.elapsedMs !== sample.previous) {
      sample.previous = frame.elapsedMs;
      sample.frames.push({ ...frame });
    }
    sample.raf = requestAnimationFrame(tick);
  };
  sample.raf = requestAnimationFrame(tick);
}
function finishCapture() {
  const sample = window.__nativeBenchCapture;
  cancelAnimationFrame(sample.raf);
  window.__GAME_PERF__.stop();
  return {
    frames: sample.frames,
    report: window.__GAME_PERF__.report(),
    elapsedMs: performance.now() - sample.start,
    visible: !document.hidden,
  };
}
async function memory(rootPid) {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,rss='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((x) => x.trim().split(/\s+/).map(Number));
  const owned = new Set([rootPid]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [pid, ppid] of rows)
      if (owned.has(ppid) && !owned.has(pid)) {
        owned.add(pid);
        changed = true;
      }
  }
  let pssKiB = 0,
    pssProcesses = 0;
  for (const pid of owned) {
    try {
      const t = await readFile(`/proc/${pid}/smaps_rollup`, 'utf8');
      pssKiB += Number(/^Pss:\s+(\d+)/m.exec(t)?.[1] || 0);
      pssProcesses++;
    } catch {
      /* unavailable */
    }
  }
  return {
    processes: owned.size,
    rssMiB: rows.filter(([pid]) => owned.has(pid)).reduce((n, row) => n + row[2], 0) / 1024,
    pssMiB: pssProcesses === owned.size ? pssKiB / 1024 : null,
  };
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const artifact = JSON.parse(await readFile(path.join(options.build, 'build-info.json'), 'utf8'));
const report = {
  schema: 'terraform-native-linux-v1',
  startedAt: new Date().toISOString(),
  source: artifact,
  binary: { path: options.binary, sha256: digest(await readFile(options.binary)) },
  environment: {
    display: sessionEnv.DISPLAY,
    backend: 'X11/XWayland',
    webkitOverrides: Object.fromEntries(
      [
        'WEBKIT_DMABUF_RENDERER_FORCE_SHM',
        'WEBKIT_DISABLE_DMABUF_RENDERER',
        'WEBKIT_DISABLE_COMPOSITING_MODE',
        '__NV_DISABLE_EXPLICIT_SYNC',
      ]
        .filter((key) => sessionEnv[key] !== undefined)
        .map((key) => [key, sessionEnv[key]])
    ),
    hostLoad: loadavg(),
  },
  protocol: {
    ...options,
    width: 1280,
    height: 720,
    dpr: options.dpr,
    seed: 42,
    fixture: plan.fixtureVersion,
    construction: 'synthetic cost-bypass fixture',
    cpuThrottle: 'none',
    note: 'post-bootstrap seed and synthetic terrain, same injected hooks; native and browser caches differ; cross-runtime diagnostic, not calibrated regression evidence',
  },
  trials: [],
};
const lockFile = path.join(tmpdir(), `terraform-benchmark-${process.getuid()}.lock`);
const lock = await open(lockFile, 'wx').catch((error) => {
  throw new Error(
    `Benchmark host lock is unavailable: ${lockFile} (${error.code}); do not run simultaneous benchmarks`
  );
});
await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
await lock.close();
let web;
try {
  web = await serveBuild(options.build);
  for (const quality of String(options.qualities).split(','))
    for (let repeat = 0; repeat < options.repeats; repeat++) {
      for (const runtime of repeat % 2 ? ['chromium', 'tauri'] : ['tauri', 'chromium']) {
        if (options.runtime !== 'both' && options.runtime !== runtime) continue;
        const label = `${runtime}-${quality}-${repeat + 1}`;
        const row = { runtime, quality, repeat: repeat + 1 };
        report.trials.push(row);
        console.log(`Starting ${label}`);
        let page;
        try {
          page = runtime === 'tauri' ? await nativePage(label) : await browserPage();
          const nativeURL =
            runtime === 'tauri' ? await page.evaluate(() => location.href) : web.url;
          const url = new URL(nativeURL);
          url.searchParams.set('quality', quality);
          await page.goto(url.href);
          row.embeddedBuild = await page.evaluate(async () =>
            (await fetch('./build-info.json')).json()
          );
          assert.deepEqual(
            row.embeddedBuild,
            artifact,
            'Executable and web artifact identity differ'
          );
          await poll(
            () => page.evaluate(() => Boolean(document.querySelector('.play .button'))),
            'compiled menu'
          );
          await page.evaluate(prepare, { plan, fixtures, initial: true });
          const start = performance.now();
          console.log(`${label}: playing`);
          await page.click('.play .button');
          const ready = () =>
            page.evaluate(() => {
              const s = window.__GAME_DEBUG__?.getState?.();
              return (
                s?.isPlayerSpawned &&
                !s.isWorldLoading &&
                window.__GAME_PERF__?.getReadiness().ready
              );
            });
          await poll(ready, 'first world spawn');
          row.coldSpawnMs = performance.now() - start;
          const heights = await page.evaluate(
            (rows) =>
              rows.map(
                (x) => window.terrainManager.sampleHeightAtEngine(x.offset.x, x.offset.z)?.y ?? null
              ),
            plan.structures
          );
          const fixture = materializeFixture(plan, heights);
          await page.evaluate(seedFixture, fixture);
          await page.reload();
          await poll(
            () => page.evaluate(() => Boolean(document.querySelector('.play .button'))),
            'fixture menu'
          );
          await page.evaluate(prepare, { plan, fixtures, initial: false });
          console.log(`${label}: playing`);
          await page.click('.play .button');
          await poll(ready, 'restored fixture world');
          await page.activate();
          await sleep(options.warmup * 1000);
          await poll(
            () =>
              page.evaluate(() => {
                const r = window.__GAME_PERF__?.getReadiness();
                return r?.ready && r.pendingChunks === 0;
              }),
            'terrain and shader settle'
          );
          console.log(`${label}: fixture ready, sampling`);
          row.before = await page.evaluate(state);
          assert.equal(
            row.before.game.placedBuildingCount,
            plan.expectedCounts.structures,
            'Fixture did not restore'
          );
          assert.deepEqual(
            row.before.viewport,
            { width: 1280, height: 720, dpr: options.dpr },
            'Viewport mismatch'
          );
          assert(row.before.visible, 'Application is hidden');
          if (options.mode === 'compare') {
            await page.evaluate(startCapture);
            await sleep(options.seconds * 1000);
            row.idle = await page.evaluate(finishCapture);
            assert(row.idle.frames.length >= 30, 'Insufficient visible rendered frames');
            row.metrics = {
              fps: 1000 / summarize(row.idle.frames.map((x) => x.frameMs)).mean,
              frameMs: summarize(row.idle.frames.map((x) => x.frameMs)),
              cpuMs: summarize(row.idle.frames.map((x) => x.cpuMs)),
              drawCalls: summarize(row.idle.frames.map((x) => x.drawCalls)),
              triangles: summarize(row.idle.frames.map((x) => x.activeTriangles)),
            };
          }
          row.memory = await memory(page.pid);
          row.after = await page.evaluate(state);
          assert.deepEqual(row.after.errors, [], 'Runtime errors');
          await page.screenshot(path.join(output, `${label}.png`));
          await page.evaluate(() => document.querySelector('#canvas').focus());
          await page.move(true);
          await sleep(900);
          await page.move(false);
          row.movement = {
            before: row.after.game.playerPosition,
            after: (await page.evaluate(state)).game.playerPosition,
          };
          row.passed = true;
          console.log(
            `${label}: ${row.metrics ? row.metrics.fps.toFixed(1) + ' FPS; p95 ' + row.metrics.frameMs.p95.toFixed(1) + ' ms' : 'fixture/render verification passed; no timing'}; ${row.memory.pssMiB?.toFixed(0) ?? '?'} MiB PSS; ${row.before.renderer}`
          );
        } catch (error) {
          row.passed = false;
          row.error = String(error.stack || error);
          console.error(`${label}: ${row.error}`);
          if (page)
            await page.screenshot(path.join(output, `${label}-failure.png`)).catch(() => {});
        } finally {
          await page?.close();
          await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
        }
      }
    }
} finally {
  await web?.close();
  await unlink(lockFile);
}
report.finishedAt = new Date().toISOString();
report.environment.hostLoadAfter = loadavg();
await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
process.exitCode = report.trials.every((x) => x.passed) ? 0 : 1;
