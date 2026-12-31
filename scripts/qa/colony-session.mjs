import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chromium } from '@playwright/test';
import { createServer, loadEnv } from 'vite';
import { temporaryViteCache } from './temporary-cache.mjs';
import { installTelemetry, readTelemetry } from './telemetry.mjs';
import { validateScenario, measureLayout, durableLayout } from './colony-contract.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const simpleName = (name) => {
  if (!/^[a-zA-Z0-9][\w-]*$/.test(name)) throw Error('Use a simple evidence name');
  return name;
};

/** A fresh browser and local server per run. All setup writes finish before input play begins. */
export async function runColonyScenario(scenario, options = {}) {
  validateScenario(scenario);
  const root = process.cwd();
  const label = simpleName(options.label ?? new Date().toISOString().replace(/[:.]/g, '-'));
  const out = path.resolve('playtest-results/colony', label);
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.mkdir(out); // Never replace evidence, even after an interrupted run.
  const report = {
    label,
    mode: scenario.mode,
    hypothesis: scenario.hypothesis,
    started: new Date().toISOString(),
    result: 'running',
    claim:
      scenario.mode === 'fixture'
        ? 'Prepared colony feature test; no progression claim'
        : 'Fresh-save input playtest',
    setup: {
      location: scenario.location ?? null,
      layout: scenario.layout ?? [],
      inventory: scenario.inventory ?? {},
    },
    actions: [],
    checks: [],
    notes: [],
    errors: [],
    console: [],
    checkpoints: [],
  };
  let server,
    browser,
    context,
    page,
    anchor,
    phase = 'setup',
    checkpointIndex = 0;
  const started = Date.now();
  const log = (action, detail = {}) => {
    report.actions.push({ seconds: (Date.now() - started) / 1000, phase, action, ...detail });
    console.log('[' + label + '] ' + phase + ': ' + action);
  };
  const write = (name, data) => fs.writeFile(path.join(out, name), JSON.stringify(data, null, 2));
  const aliases = {};
  const abort = (reason) => {
    report.interrupted = reason;
    void context?.close().catch(() => {});
  };
  const interrupt = () => abort('process signal');
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const deadline = setTimeout(
    () => abort('overall real-time deadline'),
    (scenario.timeout ?? 300_000) + 240_000
  );
  const state = () =>
    page.evaluate(async () => {
      const b = (await import('/src/stores/buildingStore.ts')).useBuildingStore();
      const p = (await import('/src/stores/productionStore.ts')).useProductionStore();
      const c = (await import('/src/stores/colonyStore.ts')).useColonyStore();
      const i = (await import('/src/stores/inventoryStore.ts')).useInventoryStore();
      const W = (await import('/src/models/terrain/WorldManager.ts')).default;
      const geographic = W.toGlobal(
        window.scene.getMeshByName('playerFoot_' + i.currentPlayerId).position
      );
      const camera = window.scene.activeCamera;
      return JSON.parse(
        JSON.stringify({
          game: window.__GAME_DEBUG__.getState(),
          sites: b.placedBuildings,
          geographicPlayer: { x: geographic.x, y: geographic.y, z: geographic.z },
          inventory: i.items.map(({ id, name, quantity }) => ({ id, name, quantity })),
          production: p.data,
          colony: c.data,
          productionBusy: p.busy,
          camera: {
            name: camera.name,
            position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
          },
        })
      );
    });
  async function checkpoint(name) {
    const stem = String(++checkpointIndex).padStart(2, '0') + '-' + simpleName(name);
    const observed = await state();
    await page.screenshot({ path: path.join(out, stem + '.png') });
    await write(stem + '.json', observed);
    await context.storageState({ path: path.join(out, stem + '-save.json'), indexedDB: true });
    report.checkpoints.push({ name, stem, seconds: (Date.now() - started) / 1000 });
    log('checkpoint', { name });
    await write('report.json', report);
    return observed;
  }
  async function ready() {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(
      () => {
        const s = window.__GAME_DEBUG__?.getState();
        return s?.isPlayerSpawned && !s.isWorldLoading && s.loadedChunkCount > 0;
      },
      null,
      { timeout: 120_000 }
    );
    await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  }
  async function waitFor(predicate, timeout = 30_000) {
    const deadline = Date.now() + timeout;
    let observed;
    do {
      observed = await state();
      if (await predicate(observed)) return observed;
      await page.waitForTimeout(250);
    } while (Date.now() < deadline);
    throw Error('Gameplay condition timed out after ' + timeout + ' ms');
  }
  function check(name, passed, observed) {
    report.checks.push({ name, result: passed ? 'pass' : 'fail', observed });
    log('check', { name, passed });
    if (!passed) throw Error('Failed check: ' + name);
  }
  async function world() {
    const ui = page.getByTestId('world-build-view');
    if (!(await ui.isVisible())) {
      await page.locator('#canvas').focus();
      await page.keyboard.press('KeyN');
    }
    await page.locator('[data-testid="world-build-view"][data-camera="drone"]').waitFor();
    return ui;
  }
  async function walk() {
    const ui = page.getByTestId('world-build-view');
    if (await ui.isVisible()) await ui.getByRole('button', { name: 'Done', exact: true }).click();
    await ui.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => window.scene.activeCamera.name !== 'construction-view');
    await page.locator('#canvas').focus();
    log('walk-view');
  }
  async function holdKey(key, milliseconds) {
    if (!Number.isFinite(milliseconds) || milliseconds < 1 || milliseconds > 10_000)
      throw Error('Hold a key for 1–10000 ms per action');
    log('hold-key', { key, milliseconds });
    await page.keyboard.down(key);
    try {
      await page.waitForTimeout(milliseconds);
    } finally {
      await page.keyboard.up(key);
    }
  }
  async function inspect(name) {
    const id = aliases[name] ?? name;
    const ui = await world();
    await ui.getByRole('button', { name: 'Manage', exact: true }).click();
    const pin = ui.locator('[data-pin=' + JSON.stringify(id) + ']');
    let clickable = false;
    for (let i = 0; i < 12; i++) {
      try {
        // Keyboard focus reveals labels suppressed by the crowded-colony view.
        await pin.focus({ timeout: 500 });
        await pin.click({ trial: true, timeout: 500 });
        clickable = true;
        break;
      } catch {
        await ui.getByRole('button', { name: 'Zoom out', exact: true }).click();
      }
    }
    if (!clickable)
      throw Error(
        'Building pin is outside the accessible view; pan closer before inspecting ' + name
      );
    await pin.click();
    // Opening the inspector reserves part of the viewport. Pan through real
    // pointer input so the selected model stays visible beside its controls.
    await page.getByTestId('building-inspector').waitFor({ state: 'visible' });
    for (let step = 0; step < 6; step++) {
      const pan = await page.evaluate(async (id) => {
        const b = (await import('/src/stores/buildingStore.ts')).useBuildingStore();
        const site = b.placedBuildings.find((s) => s.id === id);
        const s = window.scene,
          c = s.activeCamera;
        const V = c.position.constructor,
          M = s.getTransformMatrix().constructor;
        const viewport = c.viewport.toGlobal(innerWidth, innerHeight);
        const point = V.Project(
          new V(site.position.x, site.position.y + 1, site.position.z),
          M.Identity(),
          c.getTransformationMatrix(),
          viewport
        );
        const x = viewport.x + viewport.width / 2,
          y = innerHeight * 0.55;
        const dx = Math.max(-150, Math.min(150, x - point.x));
        const dy = Math.max(-150, Math.min(150, y - point.y));
        return {
          x,
          y,
          dx,
          dy,
          error: Math.hypot(x - point.x, y - point.y),
          clear: !!document.elementFromPoint(x, y)?.closest('[data-testid="world-ground"]'),
        };
      }, id);
      if (pan.error < 25) break;
      if (!pan.clear) throw Error('Inspection camera pan is covered by another control');
      await page.mouse.move(pan.x, pan.y);
      await page.mouse.down({ button: 'right' });
      try {
        await page.mouse.move(pan.x + pan.dx, pan.y + pan.dy, { steps: 6 });
      } finally {
        await page.mouse.up({ button: 'right' });
      }
    }
    log('inspect', { name, id });
    return ui;
  }
  async function tool(name) {
    const ui = await world();
    const menu = ui.getByRole('menu', { name: 'Site tools', exact: true });
    if (!(await menu.isVisible())) await ui.getByRole('button', { name: /^Site tools/ }).click();
    await menu.getByRole('menuitem', { name, exact: true }).click();
    await menu.waitFor({ state: 'hidden' });
    log('choose-tool', { name });
  }
  async function place(blueprint, { name, x, z, turns = 0 }) {
    if (
      !name ||
      aliases[name] ||
      ![x, z].every(Number.isFinite) ||
      !Number.isInteger(turns) ||
      Math.abs(turns) > 8
    )
      throw Error('Placement requires a new alias, finite x/z offsets and -8..8 rotation steps');
    simpleName(name);
    const ui = await world();
    const market = ui.getByTestId('structure-market');
    if (!(await market.isVisible())) {
      const back = ui.getByTestId('back-to-market');
      if (await back.isVisible()) await back.click();
      else await ui.getByRole('button', { name: 'Structures', exact: true }).click();
    }
    await market.getByTestId('blueprint-' + blueprint).hover();
    await market.getByTestId('build-blueprint-' + blueprint).click();
    await market.waitFor({ state: 'hidden' });
    const prior = await state();
    // Projection reads the live camera; the actual pick, quote and payment use UI input.
    const point = await page.evaluate(
      async ({ anchor, x, z }) => {
        const Vector3 = window.scene.activeCamera.position.constructor;
        const Matrix = window.scene.getTransformMatrix().constructor;
        const W = (await import('/src/models/terrain/WorldManager.ts')).default;
        const enginePoint = W.toEngine(new Vector3(anchor.x, anchor.y, anchor.z));
        enginePoint.x += x;
        enginePoint.z += z;
        const ground = window.terrainManager.sampleHeightAtEngine(enginePoint.x, enginePoint.z);
        if (!ground) throw Error('Requested placement terrain is not loaded');
        enginePoint.y = ground.y;
        const s = window.scene,
          e = s.getEngine(),
          c = s.activeCamera;
        const projected = Vector3.Project(
          enginePoint,
          Matrix.Identity(),
          s.getTransformMatrix(),
          c.viewport.toGlobal(e.getRenderWidth(), e.getRenderHeight())
        );
        const canvas = e.getRenderingCanvas().getBoundingClientRect();
        return {
          x: canvas.x + (projected.x * canvas.width) / e.getRenderWidth(),
          y: canvas.y + (projected.y * canvas.height) / e.getRenderHeight(),
        };
      },
      { anchor, x, z }
    );
    const hit = await page.evaluate(
      ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid="world-ground"]'),
      point
    );
    if (!hit)
      throw Error('Placement point is covered or outside the view; pan/zoom with player controls');
    await page.mouse.click(point.x, point.y);
    for (let i = 0; i < Math.abs(turns); i++)
      await ui
        .getByRole('button', { name: turns > 0 ? 'Rotate right' : 'Rotate left', exact: true })
        .click();
    const button = ui.getByTestId('world-place');
    await button.waitFor({ state: 'visible' });
    if (!(await button.isEnabled()))
      throw Error('Placement rejected; inspect preview costs, terrain and clearance');
    await button.click();
    const next = await waitFor((s) => s.sites.length > prior.sites.length);
    const placed = next.sites.find((s) => !prior.sites.some((old) => old.id === s.id));
    if (placed.blueprintId !== blueprint) throw Error('Unexpected blueprint placed');
    aliases[name] = placed.id;
    log('paid-ui-placement', { name, blueprint, x, z, turns, id: placed.id });
    return placed.id;
  }
  async function view(name) {
    if (name === 'ground') return walk();
    if (!['overview', 'orbit'].includes(name))
      throw Error('View must be overview, orbit or ground');
    const ui = await world();
    await ui.getByRole('button', { name: 'Center on player', exact: true }).click();
    if (name === 'overview') {
      for (let i = 0; i < 3; i++)
        await ui.getByRole('button', { name: 'Zoom out', exact: true }).click();
    } else {
      const orbit = ui.getByRole('button', { name: 'Orbit', exact: true });
      if ((await orbit.getAttribute('aria-pressed')) !== 'true') await orbit.click();
      const box = await ui.getByTestId('world-ground').boundingBox();
      await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.65);
      await page.mouse.down();
      try {
        await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.53, { steps: 12 });
      } finally {
        await page.mouse.up();
      }
      await orbit.click();
    }
    log('view', { name });
  }
  try {
    const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' });
    // Hash the actual runtime and runner, including uncommitted/untracked source files.
    const sourceHashes = {};
    async function scan(dir) {
      for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) await scan(file);
        else sourceHashes[file] = hash(await fs.readFile(path.join(root, file)));
      }
    }
    await scan('src');
    await scan('scripts/qa');
    for (const file of [
      'scripts/playtest-colony.mjs',
      'package-lock.json',
      'vite.config.js',
      'index.html',
    ])
      sourceHashes[file] = hash(await fs.readFile(path.join(root, file)));
    if (options.scenarioFile)
      await fs.copyFile(options.scenarioFile, path.join(out, 'scenario.mjs'));
    await write('provenance.json', {
      root,
      revision,
      dirty,
      sourceHashes,
      node: process.version,
      scenarioHash: options.scenarioFile ? hash(await fs.readFile(options.scenarioFile)) : null,
      inputMode: 'keyboard/pointer/UI after declared setup',
      clockMode: 'real time; no injected ticks',
    });
    server = await createServer({
      root,
      logLevel: 'warn',
      cacheDir: temporaryViteCache(),
      plugins: [
        {
          name: 'colony-qa-no-watch',
          configResolved(config) {
            config.server.watch = null;
          },
        },
      ],
      define: {
        'import.meta.env.VUE_APP_RESOURCES_PATH': JSON.stringify(
          loadEnv('development', root, 'VUE_APP_').VUE_APP_RESOURCES_PATH || '/resources/'
        ),
      },
      optimizeDeps: { entries: [path.join(root, 'index.html')] },
      server: {
        host: '127.0.0.1',
        port: Number(options.port ?? 4192),
        strictPort: true,
        watch: null,
      },
    });
    await server.listen();
    log('server-ready');
    const renderer = options.renderer ?? 'hardware';
    if (!['hardware', 'software'].includes(renderer))
      throw Error('Renderer must be hardware or software');
    report.renderer = renderer;
    browser = await chromium.launch({
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
      headless: !options.headed,
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        renderer === 'software' ? '--use-angle=swiftshader-webgl' : '--use-angle=gl-egl',
        '--enable-unsafe-swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    });
    const touch = scenario.touch === true;
    const viewport = touch ? { width: 844, height: 390 } : { width: 1280, height: 800 };
    report.browserContext = {
      viewport,
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: scenario.reducedMotion === true ? 'reduce' : 'no-preference',
    };
    context = await browser.newContext({
      ...report.browserContext,
      recordVideo: {
        dir: path.join(out, 'video'),
        size: touch ? { width: 844, height: 844 } : viewport,
      },
    });
    await context.tracing.start({ screenshots: true, snapshots: true });
    page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.setDefaultNavigationTimeout(120_000);
    page.on('pageerror', (error) => report.errors.push(error.message));
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type()) && report.console.length < 100)
        report.console.push({ type: message.type(), text: message.text() });
    });
    await page.goto('http://127.0.0.1:' + (options.port ?? 4192) + '/?quality=low', {
      waitUntil: 'domcontentloaded',
    });
    if (scenario.location) {
      // Boot imports legacy keys only once. Seed after hydration and
      // before Play, through the same acknowledged position writer.
      await page.locator('.play .button').first().waitFor();
      await page.evaluate(async ({ latitude, longitude }) => {
        const { saveRecord } = await import('/src/services/GameRecords.ts');
        await saveRecord('playerGlobalPosition', {
          position: { x: (longitude + 180) / 360, z: (90 - latitude) / 180 },
        });
      }, scenario.location);
      log('seed-location', scenario.location);
    }
    await ready();
    log('player-ready');
    await checkpoint('arrival');
    // A first landing is a player choice during boot. Entry can outlast the
    // originating click, so the post-landing atlas guard starts after this hook.
    if (scenario.onArrival) {
      log('begin-arrival-input');
      await scenario.onArrival({
        page,
        checkpoint,
        check,
        log,
        state,
        note(text) {
          report.notes.push(text);
          log('note', { text });
        },
      });
      log('end-arrival-input');
    }
    if (scenario.mode === 'fixture') {
      Object.assign(
        aliases,
        await page.evaluate(
          async ({ layout, inventory }) => {
            const b = (await import('/src/stores/buildingStore.ts')).useBuildingStore();
            const W = (await import('/src/models/terrain/WorldManager.ts')).default;
            const i = (await import('/src/stores/inventoryStore.ts')).useInventoryStore();
            const { productionItem } = await import('/src/models/machines/Production.ts');
            const { seedSites } = await import('/scripts/qa/seed-sites.ts');
            const result = {};
            for (const site of layout) {
              if (!b.availableBlueprints.some((bp) => bp.id === site.blueprint))
                throw Error('Unknown blueprint ' + site.blueprint);
              const id = window.__GAME_DEBUG__.placeBuildingNearPlayer(
                site.blueprint,
                site.x,
                site.z
              );
              if (!id) throw Error('Could not seed ' + site.name);
              const placed = b.placedBuildings.find((s) => s.id === id);
              const ground = window.terrainManager.sampleHeightAtEngine(
                placed.position.x,
                placed.position.z
              );
              if (!ground) throw Error('Terrain not loaded for ' + site.name);
              const angle = ((site.yaw ?? 0) * Math.PI) / 360;
              placed.rotation = { x: 0, y: Math.sin(angle), z: 0, w: Math.cos(angle) };
              const v = window.scene.activeCamera.position
                .clone()
                .set(placed.position.x, placed.position.y, placed.position.z);
              const global = W.toGlobal(v);
              placed.globalPosition = { x: global.x, y: global.y, z: global.z };
              placed.surfaceFrameVersion = 2;
              placed.anchorVersion = 2;
              result[site.name] = id;
            }
            await seedSites(b, Object.values(result));
            for (const [item, quantity] of Object.entries(inventory)) {
              const added = await i.addItem(i.currentPlayerId, productionItem(item, quantity));
              if (added !== quantity) throw Error('Inventory capacity rejected grant ' + item);
            }
            return result;
          },
          { layout: scenario.layout ?? [], inventory: scenario.inventory ?? {} }
        )
      );
      log('seed-fixture', { aliases, inventory: scenario.inventory ?? {} });
      // Load fixture meshes from durable data; yaw and planetary anchors match the saved colony.
      await page.reload();
      await ready();
    }
    report.aliases = aliases;
    phase = 'play';
    anchor = (await state()).geographicPlayer;
    report.capabilities = await installTelemetry(page, { allowAtlasTravel: true });
    const baseline = await checkpoint('ready-to-play');
    report.setupDistances = measureLayout(
      baseline.sites.map((s) => ({
        ...s,
        name: Object.keys(aliases).find((k) => aliases[k] === s.id),
      }))
    );
    const qa = {
      page,
      out,
      aliases,
      state,
      checkpoint,
      check,
      waitFor,
      world,
      walk,
      inspect,
      tool,
      place,
      view,
      holdKey,
      log,
      note(text) {
        report.notes.push(text);
        log('note', { text });
      },
    };
    let timer;
    try {
      await Promise.race([
        scenario.run(qa),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error('Scenario exceeded its real-time budget')),
            scenario.timeout ?? 300_000
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    const before = await checkpoint('before-reload');
    report.distances = measureLayout(
      before.sites.map((s) => ({
        ...s,
        name: Object.keys(aliases).find((k) => aliases[k] === s.id),
      }))
    );
    await write('telemetry.json', await readTelemetry(page));
    const forbidden = await page.evaluate(() => window.__lateForbiddenCalls ?? []);
    check('no-developer-mutations-during-play', forbidden.length === 0, forbidden);
    if (!report.checks.some((c) => c.name !== 'no-developer-mutations-during-play'))
      throw Error('Scenario must check a gameplay outcome; screenshots alone cannot pass');
    phase = 'reload';
    await page.reload();
    await ready();
    const after = await checkpoint('after-reload');
    check(
      'durable-structures-survive-reload',
      JSON.stringify(durableLayout(before.sites)) === JSON.stringify(durableLayout(after.sites)),
      {
        before: durableLayout(before.sites),
        after: durableLayout(after.sites),
      }
    );
    if (scenario.afterReload) {
      await installTelemetry(page, { allowAtlasTravel: true });
      await scenario.afterReload(qa, before, after);
      await checkpoint('reload-verified');
      const forbidden = await page.evaluate(() => window.__lateForbiddenCalls ?? []);
      check('no-developer-mutations-after-reload', forbidden.length === 0, forbidden);
    }
    check('no-page-errors', report.errors.length === 0, report.errors);
    report.result = 'pass';
  } catch (error) {
    report.result = 'fail';
    report.failure = error.stack ?? String(error);
    if (page && !page.isClosed()) {
      try {
        await checkpoint('failure');
      } catch (captureError) {
        report.captureError = String(captureError);
        await page.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {});
      }
    }
  } finally {
    clearTimeout(deadline);
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    report.finished = new Date().toISOString();
    const cleanupErrors = [];
    const cleanup = async (operation) => {
      try {
        await operation();
      } catch (error) {
        cleanupErrors.push(String(error));
      }
    };
    if (context) {
      await cleanup(() => context.tracing.stop({ path: path.join(out, 'trace.zip') }));
      await cleanup(() => context.close());
    }
    await cleanup(() => browser?.close());
    await cleanup(() => server?.close());
    if (cleanupErrors.length) {
      report.cleanupErrors = cleanupErrors;
      report.result = 'fail';
    }
    if (report.interrupted) report.result = 'fail';
    await write('report.json', report);
  }
  console.log(
    JSON.stringify(
      { result: report.result, mode: report.mode, out, failure: report.failure },
      null,
      2
    )
  );
  return report;
}
