import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { colonyBrowserOptions } from './colony-options.mjs';
import { chromium } from '@playwright/test';
import { createServer, loadEnv } from 'vite';
import { createQaRun, withQaRunEnvironment } from './run-storage.mjs';
import { temporaryViteCache, diskEvidenceRoot } from './temporary-cache.mjs';
import { assertQaAdmission } from './host-resources.mjs';
import { installTelemetry, readTelemetry } from './telemetry.mjs';
import { validateScenario, measureLayout, durableLayout } from './colony-contract.mjs';
import { GamepadDriver } from './gamepad-driver.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const simpleName = (name) => {
  if (!/^[a-zA-Z0-9][\w-]*$/.test(name)) throw Error('Use a simple evidence name');
  return name;
};
function replayArgs(argv) {
  const redactions = [];
  const sensitive =
    /(auth|password|secret|token|credential|cookie|api[-_]?key|invite|join[-_]?code)/i;
  const args = argv.map((arg) => {
    const match = /^--([^=]+)=(.*)$/.exec(arg);
    if (!match) return arg;
    const [, key, value] = match;
    if (sensitive.test(key)) {
      redactions.push(key);
      return `--${key}=[redacted]`;
    }
    if (['url', 'dev-url'].includes(key)) {
      try {
        const url = new URL(value);
        let changed = false;
        for (const name of [...url.searchParams.keys()]) {
          if (sensitive.test(name)) {
            url.searchParams.set(name, '[redacted]');
            changed = true;
          }
        }
        if (url.hash) {
          url.hash = '';
          changed = true;
        }
        if (changed) redactions.push(`${key} query/fragment`);
        return `--${key}=${url.href}`;
      } catch {
        return arg;
      }
    }
    return arg;
  });
  return { args, redactions };
}

// Playwright serializes this function for fixture setup. No pack writes here.
export async function fixtureItems(
  inventory,
  store = window.__colonyStores().get('inventory'),
  loadCrafting = () => import('/src/models/building/CraftingRecipe.ts')
) {
  const result = {};
  for (const [id, quantity] of Object.entries(inventory)) {
    const item = ['methane', 'oxygen'].includes(id)
      ? (await loadCrafting()).createCraftedItem(id, quantity)
      : store.createItemFromId(id, quantity);
    if (!item) throw Error('Unknown fixture inventory item: ' + id);
    result[id] = item;
  }
  return result;
}

// Serialized only during declared fixture setup, before the first reload and
// input boundary. Injectable engine dependencies keep the contract testable
// without launching a browser; real runs use the game's current registries.
export async function fixtureProduction({ prepared, aliases }, engine) {
  if (prepared === undefined) return { aliases: {}, nodes: [], lines: [], stock: {} };
  if (!engine) {
    const [production, flow, plan, geometry, sdk, contract] = await Promise.all([
      import('/src/models/machines/Production.ts'),
      import('/src/models/machines/FactoryFlow.ts'),
      import('/src/models/building/SitePlan.ts'),
      import('/src/models/building/ConveyorGeometry.ts'),
      import('/src/models/machines/AutomationSDK.ts'),
      import('/scripts/qa/colony-contract.mjs'),
    ]);
    const stores = window.__colonyStores();
    engine = {
      ...production,
      ...flow,
      ...plan,
      ...geometry,
      bufferPort: sdk.bufferPort,
      validatePrepared: contract.validatePrepared,
      production: stores.get('production'),
      sites: stores.get('building').placedBuildings,
      player: window.__GAME_DEBUG__.getState().playerPosition,
      ground: (x, z) => window.terrainManager.sampleHeightAtEngine(x, z)?.y,
      geographic: (point) => window.__colonyGeographic(point),
      id: () => crypto.randomUUID(),
    };
  }
  const structures = new Map(
    Object.entries(aliases).map(([name, id]) => {
      const site = engine.sites.find((site) => site.id === id);
      if (!site) throw Error('Prepared structure is unavailable: ' + name);
      return [name, site];
    })
  );
  engine.validatePrepared(
    prepared,
    [...structures].map(([name, site]) => ({
      name,
      x: site.position.x - engine.player.x,
      z: site.position.z - engine.player.z,
    }))
  );
  const items = engine.productionItemIds();
  const stock = {};
  for (const [name, declared] of Object.entries(prepared.stock ?? {})) {
    const site = structures.get(name);
    let total = 0;
    for (const [id, quantity] of Object.entries(declared)) {
      if (!items.includes(id)) throw Error('Unknown prepared production item: ' + id);
      total += quantity;
    }
    if (total > engine.bufferCapacity(site.blueprintId))
      throw Error('Prepared stock exceeds ' + name + ' buffer capacity');
    stock[site.id] = { ...declared };
  }
  const nodes = [],
    nodeSites = [],
    nodeAliases = {};
  for (const node of prepared.nodes ?? []) {
    const x = engine.player.x + node.x,
      z = engine.player.z + node.z;
    const ground = engine.ground(x, z);
    if (!Number.isFinite(ground)) throw Error('Terrain not loaded for prepared node ' + node.name);
    const position = { x, y: ground + engine.bufferPort.offset.y + (node.lift ?? 0), z };
    const global = engine.geographic(position);
    if (![global.x, global.y, global.z].every(Number.isFinite))
      throw Error('Invalid geographic anchor for prepared node ' + node.name);
    const id = 'prepared-node-' + engine.id();
    nodes.push({ id, globalPosition: { x: global.x, y: global.y, z: global.z } });
    const site = {
      id,
      blueprintId: 'conveyor_junction',
      position,
      globalPosition: nodes.at(-1).globalPosition,
    };
    nodeSites.push(site);
    structures.set(node.name, site);
    nodeAliases[node.name] = id;
  }
  const sites = [...engine.sites, ...nodeSites],
    lines = [];
  for (const declaration of prepared.lines ?? []) {
    const from = structures.get(declaration.from),
      to = structures.get(declaration.to);
    const draft = {
      kind: declaration.kind,
      from: from.id,
      to: to.id,
      item: declaration.item ?? 'iron',
      bends: [],
      reserve: 0,
      fast: false,
      ...(declaration.kind === 'belt'
        ? {
            auto: declaration.auto ?? true,
            fromPort: engine.resolveConveyorPort(from, true)?.id,
            toPort: engine.resolveConveyorPort(to, false)?.id,
          }
        : {}),
    };
    if (!items.includes(draft.item)) throw Error('Unknown prepared cargo item: ' + draft.item);
    if (draft.kind === 'belt' && (!draft.fromPort || !draft.toPort))
      throw Error('Prepared conveyor requires real item ports');
    const quote = engine.quoteLine(
      draft,
      sites,
      [...(engine.production.data.lines ?? []), ...lines],
      '',
      {
        ground: engine.ground,
      }
    );
    if (quote.issue)
      throw Error(
        'Prepared line ' + declaration.from + ' → ' + declaration.to + ': ' + quote.issue
      );
    const line = {
      ...draft,
      id: 'prepared-line-' + engine.id(),
      sections: quote.sections,
      progress: 0,
      paused: false,
      ...(draft.kind === 'belt' ? { surveyLength: quote.length } : {}),
    };
    if (!engine.validLine(line, items))
      throw Error('Invalid prepared line ' + declaration.from + ' → ' + declaration.to);
    lines.push(line);
  }
  const saved = await engine.production.transact(({ production }) => {
    const ids = new Set([
      ...(production.conveyorJunctions ?? []).map((node) => node.id),
      ...(production.lines ?? []).map((line) => line.id),
      ...engine.sites.map((site) => site.id),
    ]);
    for (const row of [...nodes, ...lines]) {
      if (ids.has(row.id)) throw Error('Prepared ID collision');
      ids.add(row.id);
    }
    for (const [id, declared] of Object.entries(stock)) {
      const unit = engine.unitFor(production, id);
      if (Object.values(unit.stock).some((quantity) => quantity !== 0))
        throw Error('Prepared stock cannot replace existing material');
      unit.stock = { ...declared };
    }
    production.conveyorJunctions = [...(production.conveyorJunctions ?? []), ...nodes];
    production.lines = [...(production.lines ?? []), ...lines];
    return '';
  });
  if (!saved) throw Error('Prepared production was not saved: ' + engine.production.message);
  return { aliases: nodeAliases, nodes, lines, stock };
}

/** A fresh browser and local server per run. All setup writes finish before input play begins. */
export async function runColonyScenario(scenario, options = {}) {
  validateScenario(scenario);
  assertQaAdmission(); // Public and preview targets skip the local Vite cache.
  const root = process.cwd();
  const target = colonyBrowserOptions(scenario, options);
  const label = simpleName(options.label ?? new Date().toISOString().replace(/[:.]/g, '-'));
  const legacyRoot =
    options['evidence-root'] == null ? null : diskEvidenceRoot(options['evidence-root']);
  const runStorage = createQaRun({ task: 'colony', label });
  const out = legacyRoot ? path.join(legacyRoot, label) : runStorage.evidence;
  let report;
  const lifecycle = { helpersStarted: false, helpersClosed: false };
  try {
    if (legacyRoot) {
      await fs.mkdir(legacyRoot, { recursive: true, mode: 0o700 });
      await fs.mkdir(out, { mode: 0o700 });
      await fs.writeFile(
        path.join(runStorage.evidence, 'output.json'),
        JSON.stringify({ out }, null, 2)
      );
    }
    report = await withQaRunEnvironment(runStorage, () =>
      runManagedColony(scenario, options, {
        root,
        target,
        label,
        out,
        runStorage,
        lifecycle,
      })
    );
    return report;
  } catch (error) {
    await fs.writeFile(
      path.join(runStorage.evidence, 'setup-failure.json'),
      JSON.stringify({ result: 'fail', error: error.stack ?? String(error), out }, null, 2)
    );
    throw error;
  } finally {
    if (!lifecycle.helpersStarted || lifecycle.helpersClosed) {
      try {
        const finished = runStorage.finish(
          report?.interrupted ? 'interrupted' : (report?.result ?? 'failed'),
          { out }
        );
        if (finished.scratchCleanup?.retained) {
          const detail = { out, reason: finished.scratchCleanup.reason };
          await fs.writeFile(
            path.join(runStorage.evidence, 'scratch-retained.json'),
            JSON.stringify(detail, null, 2)
          );
          console.error(`[${label}] retaining managed scratch: ${detail.reason}`);
          if (report) report.scratchCleanup = detail;
        } else if (report) {
          report.scratchCleanup = { retained: false };
        }
      } catch (error) {
        if (report) {
          report.result = 'fail';
          report.storageCleanupError = String(error);
        }
        await fs.writeFile(
          path.join(runStorage.evidence, 'cleanup-retained.json'),
          JSON.stringify({ out, reason: String(error) }, null, 2)
        );
        console.error(`[${label}] retaining managed scratch after cleanup error: ${error.message}`);
      }
    } else {
      const detail = { out, reason: 'Browser or server helper shutdown was not confirmed.' };
      await fs.writeFile(
        path.join(runStorage.evidence, 'cleanup-retained.json'),
        JSON.stringify(detail, null, 2)
      );
      console.error(`[${label}] retaining managed scratch: ${detail.reason}`);
      if (report) {
        report.result = 'fail';
        report.scratchCleanup = { retained: true, reason: detail.reason };
      }
    }
    if (report && legacyRoot) report.managedRun = runStorage.manifestPath;
    if (report) await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
    console.log(
      JSON.stringify(
        {
          result: report?.result ?? 'fail',
          mode: report?.mode,
          out,
          failure: report?.failure,
          managedRun: runStorage.manifestPath,
          scratchCleanup: report?.scratchCleanup ?? { retained: true },
        },
        null,
        2
      )
    );
  }
}

async function runManagedColony(
  scenario,
  options,
  { root, target, label, out, runStorage, lifecycle }
) {
  let pad;
  const {
    devUrl,
    url: publicUrl,
    touch,
    context: { viewport },
  } = target;
  const report = {
    label,
    mode: scenario.mode,
    hypothesis: scenario.hypothesis,
    started: new Date().toISOString(),
    result: 'running',
    capture: { traceScreenshots: scenario.traceScreenshots !== false, video: true, snapshots: true },
    claim:
      scenario.mode === 'fixture'
        ? 'Prepared colony feature test; no progression claim'
        : 'Fresh-save input playtest',
    setup: {
      terrain: scenario.terrain ?? 'natural',
      location: scenario.location ?? null,
      startingFuel: scenario.startingFuel ?? null,
      layout: scenario.layout ?? [],
      inventory: scenario.inventory ?? {},
      equip: scenario.equip ?? [],
      paused: scenario.paused ?? [],
      clock: scenario.clock ?? null,
      prepared: scenario.prepared ?? null,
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
  const continuation = options.resume
    ? { save: path.resolve(options.resume), report: path.resolve(options['prior-report'] ?? '') }
    : null;
  let retainedStorage;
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
      const stores = window.__colonyStores();
      const b = stores.get('building'),
        p = stores.get('production'),
        c = stores.get('colony'),
        i = stores.get('inventory');
      const geographic = window.__colonyGeographic(window.__GAME_DEBUG__.getState().playerPosition);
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
    if (pad)
      await write(
        stem + '-ui.json',
        await page.evaluate(() => {
          const rect = (e) => {
            const r = e.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
          };
          const visible = (e) =>
            e.getClientRects().length &&
            getComputedStyle(e).visibility !== 'hidden' &&
            !e.closest(
              '[inert],[aria-hidden=true]:not(.input-binding-hint):not(.focused-action-binding)'
            );
          const name = (e) =>
            e?.getAttribute('aria-label') || e?.textContent?.trim().replace(/\s+/g, ' ');
          const active = document.activeElement;
          return {
            viewport: { width: innerWidth, height: innerHeight },
            focus: { name: name(active), tag: active?.tagName, rect: rect(active) },
            hints: [...document.querySelectorAll('.input-binding-hint')]
              .filter(visible)
              .map((e) => ({
                label: e.getAttribute('data-label'),
                button: e.getAttribute('data-button'),
                rect: rect(e),
                action: name(e.closest('button,[role=button]')),
                actionRect: e.closest('button,[role=button]')
                  ? rect(e.closest('button,[role=button]'))
                  : null,
              })),
            groups: [
              ...document.querySelectorAll(
                '.world-toolbar,.navigation,.gamepad-hint,.focused-action-binding,.building-inspector,.catalog-popover,.gamepad-keyboard'
              ),
            ]
              .filter(visible)
              .map((e) => ({
                name: e.getAttribute('aria-label') || e.className,
                rect: rect(e),
                words: e.textContent.trim().split(/\s+/).length,
                controls: [...e.querySelectorAll('button,input,[role=button]')]
                  .filter(visible)
                  .map((b) => ({
                    name: name(b),
                    rect: rect(b),
                    disabled: b.matches(':disabled,[aria-disabled=true]'),
                  })),
              })),
          };
        })
      );
    await context.storageState({ path: path.join(out, stem + '-save.json'), indexedDB: true });
    report.checkpoints.push({ name, stem, seconds: (Date.now() - started) / 1000 });
    log('checkpoint', { name });
    await write('report.json', report);
    return observed;
  }
  const activate = (control, options = {}) =>
    pad ? pad.activate(control) : touch ? control.tap(options) : control.click(options);
  async function ready() {
    await activate(page.locator('.play .button').first(), { timeout: 120_000 });
    await page.waitForFunction(
      () => {
        const s = window.__GAME_DEBUG__?.getState();
        return s?.isPlayerSpawned && !s.isWorldLoading && s.loadedChunkCount > 0;
      },
      null,
      { timeout: 120_000 }
    );
    await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () =>
        document
          .querySelector('#app')
          .__vue_app__?.config.globalProperties.$pinia._s.get('production')?.ready
    );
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
      if (pad) await pad.tap(12);
      else if (touch)
        await activate(page.getByRole('button', { name: 'Open construction', exact: true }));
      else {
        await page.locator('#canvas').focus();
        await page.keyboard.press('KeyN');
      }
    }
    await page.locator('[data-testid="world-build-view"][data-camera="drone"]').waitFor();
    return ui;
  }
  async function walk() {
    const ui = page.getByTestId('world-build-view');
    if (await ui.isVisible()) await activate(ui.getByRole('button', { name: 'Done', exact: true }));
    await ui.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => window.scene.activeCamera.name !== 'construction-view');
    if (!pad) await page.locator('#canvas').focus();
    log('walk-view');
  }
  async function holdKey(key, milliseconds) {
    if (pad) throw Error('Keyboard input is forbidden in a gamepad-only scenario');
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
  async function drag(x, y, dx, dy, right = false) {
    if (pad) {
      const pan = page
        .getByTestId('world-build-view')
        .getByRole('button', { name: 'Pan', exact: true });
      const switchPan = right && (await pan.getAttribute('aria-pressed')) !== 'true';
      if (switchPan) await pad.activate(pan);
      try {
        await pad.drag(x, y, dx, dy);
      } finally {
        if (switchPan) await pad.activate(pan);
      }
    } else if (touch) {
      const session = await page.context().newCDPSession(page);
      try {
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x, y, id: 1 }, ...(right ? [{ x: x + 16, y: y + 16, id: 2 }] : [])],
        });
        for (let n = 1; n <= 8; n++) {
          await session.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [
              { x: x + (dx * n) / 8, y: y + (dy * n) / 8, id: 1 },
              ...(right ? [{ x: x + 16 + (dx * n) / 8, y: y + 16 + (dy * n) / 8, id: 2 }] : []),
            ],
          });
          await page.waitForTimeout(20);
        }
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } finally {
        await session.detach();
      }
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down({ button: right ? 'right' : 'left' });
      try {
        await page.mouse.move(x + dx, y + dy, { steps: 8 });
      } finally {
        await page.mouse.up({ button: right ? 'right' : 'left' });
      }
    }
  }
  async function inspect(name) {
    const id = aliases[name] ?? name;
    const ui = await world();
    const openInspector = page.getByTestId('building-inspector');
    const current = ui.locator('[data-pin=' + JSON.stringify(id) + '].chosen');
    if (await openInspector.isVisible()) {
      if (await current.count()) return ui;
      await activate(
        openInspector.getByRole('button', { name: 'Close building inspector', exact: true })
      );
    }
    await activate(ui.getByRole('button', { name: 'Manage', exact: true }));
    const pin = ui.locator('[data-pin=' + JSON.stringify(id) + ']');
    let clickable = false;
    for (let i = 0; i < 12; i++) {
      try {
        if (pad) {
          if (!(await pin.isVisible())) throw Error('Pin outside view');
          await pad.focus(pin);
          const visible = await pin.evaluate((e) => {
            const r = e.getBoundingClientRect();
            return !!document
              .elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
              ?.closest('[data-pin]');
          });
          if (!visible) throw Error('Pin covered');
        } else {
          // Keyboard focus reveals labels suppressed by the crowded-colony view.
          await pin.focus({ timeout: 500 });
          await pin.click({ trial: true, timeout: 500 });
        }
        clickable = true;
        break;
      } catch {
        await activate(ui.getByRole('button', { name: 'Zoom out', exact: true }));
      }
    }
    if (!clickable)
      throw Error(
        'Building pin is outside the accessible view; pan closer before inspecting ' + name
      );
    await activate(pin);
    // Opening the inspector reserves part of the viewport. Pan through real
    // pointer input so the selected model stays visible beside its controls.
    await page.getByTestId('building-inspector').waitFor({ state: 'visible' });
    for (let step = 0; step < (touch ? 12 : 6); step++) {
      const pan = await page.evaluate(
        async ({ id, touch }) => {
          const b = window.__colonyStores().get('building');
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
          const width =
            typeof c.workingWidth === 'number' ? c.workingWidth * innerWidth : viewport.width;
          let left = viewport.x,
            top = viewport.y,
            right = left + width,
            bottom = innerHeight;
          const panel = document
            .querySelector('[data-testid="building-inspector"]')
            ?.getBoundingClientRect();
          const bottomPanel = panel && panel.width > innerWidth * 0.6;
          if (bottomPanel) {
            top = Math.max(top, 72);
            bottom = Math.min(bottom, panel.top);
          } else if (touch && panel?.x > left) right = Math.min(right, panel.x);
          const targetX = (left + right) / 2;
          const targetY = bottomPanel && !touch ? (top + bottom) / 2 : top + (bottom - top) * 0.55;
          const dx = Math.max(-150, Math.min(150, targetX - point.x));
          const dy = Math.max(-150, Math.min(150, targetY - point.y));
          const clear = (x, y) => {
            const offsets = touch
              ? [
                  [0, 0],
                  [-16, -16],
                  [16, 16],
                ]
              : [[0, 0]];
            return offsets.every(
              ([ox, oy]) =>
                !!document.elementFromPoint(x + ox, y + oy)?.closest('[data-testid="world-ground"]')
            );
          };
          {
            // Pan through an unobscured world area with the active input mode.
            const xs = dx < 0 ? [0.8, 0.65, 0.5, 0.35] : [0.2, 0.35, 0.5, 0.65];
            const ys = dy < 0 ? [0.8, 0.65, 0.5, 0.35] : [0.35, 0.5, 0.65, 0.8];
            for (const fx of xs)
              for (const fy of ys) {
                const x = left + (right - left) * fx,
                  y = top + (bottom - top) * fy;
                if (!clear(x, y)) continue;
                for (const scale of [1, 0.5, 0.25, 0.125])
                  if (clear(x + dx * scale, y + dy * scale))
                    return {
                      x,
                      y,
                      dx: dx * scale,
                      dy: dy * scale,
                      error: Math.hypot(targetX - point.x, targetY - point.y),
                      clear: true,
                    };
              }
          }
          return {
            x: targetX,
            y: targetY,
            dx,
            dy,
            error: Math.hypot(targetX - point.x, targetY - point.y),
            clear: clear(targetX, targetY),
          };
        },
        { id, touch }
      );
      if (pan.error < 25) break;
      if (!pan.clear) throw Error('Inspection camera pan is covered by another control');
      await drag(pan.x, pan.y, pan.dx, pan.dy, true);
    }
    log('inspect', { name, id });
    return ui;
  }
  async function tool(name) {
    const ui = await world();
    const inspector = page.getByTestId('building-inspector');
    if (await inspector.isVisible())
      await activate(
        inspector.getByRole('button', { name: 'Close building inspector', exact: true })
      );
    const menu = ui.getByRole('menu', { name: 'Site tools', exact: true });
    if (!(await menu.isVisible())) await activate(ui.getByRole('button', { name: /^Site tools/ }));
    await activate(menu.getByRole('menuitem', { name, exact: true }));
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
    if (publicUrl)
      throw Error('Public paid placement adapter is not yet supported; use normal page controls');
    if (pad) {
      const approach = await page.evaluate(
        async ({ anchor, x, z }) => {
          const V = window.scene.activeCamera.position.constructor;
          const W = (await import('/src/models/terrain/WorldManager.ts')).default;
          const p = W.toEngine(new V(anchor.x, anchor.y, anchor.z));
          p.x += x;
          p.z += z;
          const here = window.__GAME_DEBUG__.getState().playerPosition;
          return { x: p.x, z: p.z, distance: Math.hypot(p.x - here.x, p.z - here.z) };
        },
        { anchor, x, z }
      );
      if (approach.distance > 12) {
        await walk();
        await pad.walkTo(approach);
      }
    }
    const ui = await world();
    const market = ui.getByTestId('structure-market');
    if (!(await market.isVisible())) {
      const back = ui.getByTestId('back-to-market');
      if (await back.isVisible()) await activate(back);
      else await activate(ui.getByRole('button', { name: 'Structures', exact: true }));
    }
    const card = market.getByTestId('blueprint-' + blueprint);
    if (touch || pad) await activate(card);
    else await card.hover();
    if (pad && !report.controllerBuildHint) {
      const hint = market
        .getByTestId('build-blueprint-' + blueprint)
        .locator('.input-binding-hint');
      await hint.waitFor({ state: 'visible' });
      report.controllerBuildHint = {
        button: await hint.getAttribute('data-button'),
        label: await hint.getAttribute('data-label'),
      };
      check(
        'build-action-shows-controller-binding',
        report.controllerBuildHint.button === 'A',
        report.controllerBuildHint
      );
      await checkpoint('controller-build-prompt');
    }
    await activate(market.getByTestId('build-blueprint-' + blueprint));
    await market.waitFor({ state: 'hidden' });
    const prior = await state();
    // Projection reads the live camera; the actual pick, quote and payment use UI input.
    const project = () =>
      page.evaluate(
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
    const clear = (point) =>
      page.evaluate(
        ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid="world-ground"]'),
        point
      );
    let point = await project();
    if ((touch || pad) && !(await clear(point))) {
      await activate(ui.getByRole('button', { name: 'Center on player', exact: true }));
      point = await project();
      for (let step = 0; step < 8 && !(await clear(point)); step++) {
        await activate(ui.getByRole('button', { name: 'Zoom out', exact: true }));
        point = await project();
        log('placement-reframe', { name, step: step + 1 });
      }
    }
    const hit = await clear(point);
    if (!hit)
      throw Error('Placement point is covered or outside the view; pan/zoom with player controls');
    if (pad) await pad.pick(point.x, point.y);
    else if (touch) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
    for (let i = 0; i < Math.abs(turns); i++)
      await activate(
        ui.getByRole('button', { name: turns > 0 ? 'Rotate right' : 'Rotate left', exact: true })
      );
    if (pad && turns) await checkpoint('controller-rotated-preview');
    const button = ui.getByTestId('world-place');
    await button.waitFor({ state: 'visible' });
    // Wait for the normal priced/validated affordance, including streamed borders.
    // Locator input remains the only confirmation and cannot click a disabled build.
    try {
      await activate(button, { timeout: 10000 });
    } catch (error) {
      throw Error(
        'Placement rejected; inspect preview costs, terrain and clearance: ' + error.message,
        { cause: error }
      );
    }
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
    const inspector = page.getByTestId('building-inspector');
    if (await inspector.isVisible())
      await activate(
        inspector.getByRole('button', { name: 'Close building inspector', exact: true })
      );
    await activate(ui.getByRole('button', { name: 'Manage', exact: true }));
    await activate(ui.getByRole('button', { name: 'Center on player', exact: true }));
    if (name === 'overview') {
      for (let i = 0; i < 3; i++)
        await activate(ui.getByRole('button', { name: 'Zoom out', exact: true }));
    } else {
      const orbit = ui.getByRole('button', { name: 'Orbit', exact: true });
      if ((await orbit.getAttribute('aria-pressed')) !== 'true') await activate(orbit);
      const point = await page.evaluate(() => {
        for (const fx of [0.2, 0.35, 0.5, 0.65])
          for (const fy of [0.55, 0.45, 0.65]) {
            const x = innerWidth * fx,
              y = innerHeight * fy,
              dx = Math.min(80, innerWidth * 0.12),
              dy = -Math.min(60, innerHeight * 0.12);
            if (
              [x, x + dx].every((v, i) =>
                document
                  .elementFromPoint(v, y + (i ? dy : 0))
                  ?.closest('[data-testid=world-ground]')
              )
            )
              return { x, y, dx, dy };
          }
        return null;
      });
      if (!point) throw Error('No uncovered ground gesture for orbit');
      const before = (await state()).camera.position;
      await drag(point.x, point.y, point.dx, point.dy);
      await page.waitForTimeout(200);
      const after = (await state()).camera.position;
      check(
        'orbit-camera-actually-moves',
        Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z) > 0.01,
        { before, after, gesture: point }
      );
      await activate(orbit);
    }
    log('view', { name });
  }
  try {
    if (continuation) {
      if (!options['prior-report']) throw Error('Resume requires --prior-report');
      const previous = JSON.parse(await fs.readFile(continuation.report, 'utf8'));
      retainedStorage = JSON.parse(await fs.readFile(continuation.save, 'utf8'));
      // Isolated QA ports are interchangeable; browser storage is origin-scoped.
      // Preserve every saved record while restoring the one local QA origin.
      const targetOrigin = new URL(
        publicUrl ?? devUrl ?? `http://127.0.0.1:${options.port ?? 4192}`
      ).origin;
      const localOrigins = retainedStorage.origins.filter((o) =>
        ['127.0.0.1', 'localhost'].includes(new URL(o.origin).hostname)
      );
      const originMapping =
        localOrigins.length === 1 ? { from: localOrigins[0].origin, to: targetOrigin } : undefined;
      if (originMapping) localOrigins[0].origin = targetOrigin;
      Object.assign(aliases, previous.aliases);
      report.setup.continuation = {
        ...continuation,
        saveSha256: hash(await fs.readFile(continuation.save)),
        reportSha256: hash(await fs.readFile(continuation.report)),
        newGrants: 0,
        newStructures: 0,
        originMapping,
      };
    }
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
    let scenarioSha256;
    if (options.scenarioFile) {
      scenarioSha256 = hash(await fs.readFile(options.scenarioFile));
      await fs.copyFile(options.scenarioFile, path.join(out, 'scenario.mjs'));
    }
    await write('provenance.json', {
      root,
      managedRun: runStorage.manifestPath,
      evidence: out,
      scratch: runStorage.scratch,
      revision,
      dirty,
      sourceHashes,
      node: process.version,
      scenarioHash: options.scenarioFile ? hash(await fs.readFile(options.scenarioFile)) : null,
      inputMode:
        scenario.input === 'gamepad'
          ? 'standard Gamepad API hardware samples only, including launch and reload'
          : touch
            ? 'touchscreen/form input and disclosed keyboard navigation after declared setup'
            : 'keyboard/pointer/UI after declared setup',
      publicUrl: publicUrl?.href ?? null,
      localDevUrl: devUrl?.href ?? null,
      profile: touch ? 'touch' : 'desktop',
      clockMode: 'real time; no injected ticks',
    });
    const invocation = replayArgs(process.argv.slice(2));
    await write('replay-input.json', {
      schema: 'terraform-qa-replay-input/v1',
      command: [process.execPath, path.relative(root, process.argv[1]), ...invocation.args],
      cwd: root,
      redactions: invocation.redactions,
      provenance: 'provenance.json',
      revision,
      dirty: dirty.length > 0,
      packageLockSha256: sourceHashes['package-lock.json'],
      scenario: options.scenarioFile ? { artifact: 'scenario.mjs', sha256: scenarioSha256 } : null,
      setup: {
        mode: scenario.mode,
        location: scenario.location ?? null,
        assistance: scenario.assistance ?? [],
      },
      target: {
        profile: touch ? 'touch' : 'desktop',
        viewport,
        origin: publicUrl?.origin ?? devUrl?.origin ?? null,
      },
      runtime: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        renderer: options.renderer ?? 'hardware',
      },
      continuation: continuation ? { save: continuation.save, report: continuation.report } : null,
    });
    if (!publicUrl && !devUrl) {
      lifecycle.helpersStarted = true;
      server = await createServer({
        root,
        logLevel: 'warn',
        cacheDir: temporaryViteCache({ scratch: runStorage.scratch }),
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
    }
    if (server) await server.listen();
    log(publicUrl ? 'public-server' : devUrl ? 'local-dev-server' : 'server-ready', {
      url: (publicUrl ?? devUrl)?.href ?? null,
    });
    const renderer = options.renderer ?? 'hardware';
    if (!['hardware', 'software'].includes(renderer))
      throw Error('Renderer must be hardware or software');
    report.renderer = renderer;
    lifecycle.helpersStarted = true;
    browser = await chromium.launch({
      env: { ...process.env, ...runStorage.env },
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
    report.browserContext = target.context;
    context = await browser.newContext({
      ...report.browserContext,
      ...(retainedStorage ? { storageState: retainedStorage } : {}),
      recordVideo: {
        dir: path.join(out, 'video'),
        size: touch ? { width: 844, height: 844 } : viewport,
      },
    });
    await context.tracing.start({ screenshots: report.capture.traceScreenshots, snapshots: true });
    page = await context.newPage();
    if (scenario.input === 'gamepad') {
      pad = new GamepadDriver(page, log, scenario.controller);
      await pad.install();
    }
    if (scenario.terrain === 'flat') {
      const raw = Buffer.alloc(128 * 128 * 2);
      for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
      await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
        route.fulfill({ body: raw, contentType: 'application/octet-stream' })
      );
      log('seed-flat-terrain', {
        rawHeight: 32768,
        scope: 'Declared fixture; not planetary terrain acceptance',
      });
    }
    page.setDefaultTimeout(30_000);
    // Cold isolated Vite optimizers can take over two minutes on a busy host.
    // This only affects loading the game, never the scenario's real-time play budget.
    page.setDefaultNavigationTimeout(300_000);
    page.on('pageerror', (error) => report.errors.push(error.message));
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type()) && report.console.length < 100)
        report.console.push({ type: message.type(), text: message.text() });
    });
    const bridge = await build({
      entryPoints: [path.join(root, 'scripts/qa/colony-browser.ts')],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
    });
    await fs.writeFile(path.join(out, 'browser-bridge.js'), bridge.outputFiles[0].text);
    report.browserBridgeSha256 = hash(bridge.outputFiles[0].contents);
    await page.addInitScript({ content: bridge.outputFiles[0].text });
    if (publicUrl) {
      report.servedBefore = await (
        await context.request.get(new URL('/build-info.json', publicUrl).href)
      ).json();
      if (report.servedBefore.dirty !== false)
        throw Error('Public game must identify a clean release');
    }
    if (scenario.location && !continuation) {
      await page.addInitScript(({ latitude, longitude }) => {
        if (!localStorage.getItem('playerGlobalPosition'))
          localStorage.setItem(
            'playerGlobalPosition',
            JSON.stringify({
              position: { x: (longitude + 180) / 360, z: (90 - latitude) / 180 },
            })
          );
      }, scenario.location);
      log('seed-location', scenario.location);
    }
    await page.goto(
      new URL('/?quality=low', publicUrl ?? devUrl ?? 'http://127.0.0.1:' + (options.port ?? 4192))
        .href,
      {
        waitUntil: 'domcontentloaded',
      }
    );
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
    if (scenario.mode === 'fixture' && !continuation) {
      if (scenario.startingFuel !== undefined) {
        await page.evaluate(async (fuel) => {
          const ship = window.__colonyStores().get('personal-starship');
          if (!ship?.landed || ship.busy || ship.refuelPending || !ship.anchor)
            throw Error('Fuel setup requires a ready, parked ship');
          const saved = await ship.write((record) => {
            record.fuel = fuel;
          });
          if (!saved) throw Error('Could not save starting fuel');
        }, scenario.startingFuel);
        log('seed-fuel', { fuel: scenario.startingFuel });
      }
      Object.assign(
        aliases,
        await page.evaluate(
          async ({ layout, inventory, grants, equip, paused, clock }) => {
            const b = window.__colonyStores().get('building');
            const stores = window.__colonyStores(),
              i = stores.get('inventory'),
              m = stores.get('machine');
            if (
              clock !== undefined &&
              !(await stores.get('colony').edit((d) => {
                d.clock = clock;
              }))
            )
              throw Error('Fixture clock was not saved');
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
              // Explicit prepared-fixture support deficit; never applied during paid play.
              placed.position.y += site.supportOffset ?? 0;
              const angle = ((site.yaw ?? 0) * Math.PI) / 360;
              placed.rotation = { x: 0, y: Math.sin(angle), z: 0, w: Math.cos(angle) };
              const v = window.scene.activeCamera.position
                .clone()
                .set(placed.position.x, placed.position.y, placed.position.z);
              const global = window.__colonyGeographic(v);
              placed.globalPosition = { x: global.x, y: global.y, z: global.z };
              placed.surfaceFrameVersion = 2;
              placed.anchorVersion = 2;
              result[site.name] = id;
            }
            if (layout.length)
              await window.__GAME_DEBUG__.savePreparedBuildings(Object.values(result));
            for (const [item, quantity] of Object.entries(inventory)) {
              const added = await i.addItem(i.currentPlayerId, grants[item]);
              if (added !== quantity) throw Error('Inventory capacity rejected grant ' + item);
            }
            for (const id of Array.isArray(equip) ? equip : equip ? [equip] : []) {
              const item = i.getItemById(id);
              if (!item || !(await i.equipItem(i.currentPlayerId, item.stackId)))
                throw Error('Fixture equipment failed: ' + id);
            }
            for (const name of paused ?? [])
              if (m.isMachineEnabled(result[name])) await m.toggleMachineEnabled(result[name]);
            return result;
          },
          {
            layout: scenario.layout ?? [],
            inventory: scenario.inventory ?? {},
            grants: await page.evaluate(fixtureItems, scenario.inventory ?? {}),
            equip: scenario.equip,
            paused: scenario.paused ?? [],
            clock: scenario.clock,
          }
        )
      );
      if (scenario.prepared !== undefined) {
        const prepared = await page.evaluate(fixtureProduction, {
          prepared: scenario.prepared,
          aliases,
        });
        Object.assign(aliases, prepared.aliases);
        report.setup.preparedResolved = prepared;
      }
      log('seed-fixture', {
        aliases,
        inventory: scenario.inventory ?? {},
        prepared: report.setup.preparedResolved ?? null,
      });
      // Load fixture meshes from durable data; yaw and planetary anchors match the saved colony.
      await page.reload();
      await ready();
    }
    report.aliases = aliases;
    phase = 'play';
    anchor = (await state()).geographicPlayer;
    const allowSurfaceHandover =
      scenario.mode === 'fixture' &&
      !!continuation &&
      !publicUrl &&
      scenario.surfaceHandover === true;
    report.capabilities = await installTelemetry(page, {
      allowAtlasTravel: true,
      allowSurfaceHandover,
      allowSourceImports: !publicUrl,
    });
    const baseline = await checkpoint('ready-to-play');
    report.setupDistances = measureLayout(
      baseline.sites.map((s) => ({
        ...s,
        name: Object.keys(aliases).find((k) => aliases[k] === s.id),
      }))
    );
    const qa = {
      page,
      pad,
      touch,
      resumed: !!continuation,
      activate,
      drag,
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
    if (pad)
      check('gamepad-only-inputs', (await pad.physicalInputs()).length === 0, {
        actions: pad.actions,
        physicalInputs: await pad.physicalInputs(),
      });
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
      await installTelemetry(page, {
        allowAtlasTravel: true,
        allowSurfaceHandover,
        allowSourceImports: !publicUrl,
      });
      await scenario.afterReload(qa, before, after);
      await checkpoint('reload-verified');
      const forbidden = await page.evaluate(() => window.__lateForbiddenCalls ?? []);
      check('no-developer-mutations-after-reload', forbidden.length === 0, forbidden);
      if (pad)
        check('gamepad-only-after-reload', (await pad.physicalInputs()).length === 0, {
          actions: pad.actions,
          physicalInputs: await pad.physicalInputs(),
        });
    }
    check('no-page-errors', report.errors.length === 0, report.errors);
    if (publicUrl) {
      report.servedAfter = await (
        await context.request.get(new URL('/build-info.json', publicUrl).href)
      ).json();
      check(
        'same-public-revision-throughout',
        report.servedBefore.revision === report.servedAfter.revision,
        { before: report.servedBefore, after: report.servedAfter }
      );
    }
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
    lifecycle.helpersClosed = cleanupErrors.length === 0;
    if (cleanupErrors.length) {
      report.cleanupErrors = cleanupErrors;
      report.result = 'fail';
    }
    if (report.interrupted) report.result = 'fail';
    await write('report.json', report);
  }
  return report;
}
