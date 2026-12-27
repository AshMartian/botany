#!/usr/bin/env node
/** Fresh, isolated browser playtest. Only UI/input actions can acquire or spend goods. */
import { chooseOption } from './qa/ui-select.mjs';
import { chromium } from '@playwright/test';
import { createServer, loadEnv } from 'vite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { temporaryViteCache } from './qa/temporary-cache.mjs';
import { runLateGame } from './qa/late-game.mjs';
import { runLateReview } from './qa/late-review.mjs';
import { runOreLoop } from './qa/ore-loop.mjs';
import { runOreResume } from './qa/ore-resume.mjs';
import { runPolarQualification } from './qa/polar-baseline.mjs';
import { runPolarOre } from './qa/polar-ore.mjs';
import { runFreshAutomation } from './qa/fresh-automation.mjs';
import { readOreNavigation } from './qa/ore-navigation.mjs';
import { readPolarRouteDiagnostic } from './qa/polar-route-diagnostic.mjs';
import { runLateFinish } from './qa/late-finish.mjs';
import { runUiFollowup } from './qa/ui-followup.mjs';
import { installTelemetry, readTelemetry } from './qa/telemetry.mjs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('='))
);
const label = args.label || 'baseline',
  root = path.resolve(args.root || '.'),
  out = path.resolve('playtest-results/progression', label);
if (await fs.stat(path.join(out, 'report.json')).catch(() => null))
  throw new Error(
    'Evidence label already exists. Choose a new --label to preserve the previous run.'
  );
await fs.mkdir(out, { recursive: true });
const server = await createServer({
  root,
  logLevel: 'warn',
  // Vite's merge ignores inline null; force the frozen QA server to use a noop
  // watcher after config resolution instead of consuming host inotify instances.
  plugins: [
    {
      name: 'frozen-qa-no-watch',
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
  cacheDir: temporaryViteCache(),
  server: { host: '127.0.0.1', port: Number(args.port || 4182), strictPort: true, watch: null },
});
await server.listen();
const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium-browser',
  handleSIGTERM: false,
  handleSIGINT: false,
  handleSIGHUP: false,
  headless: true,
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=gl-egl',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ],
});
const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    ...(args.resume ? { storageState: args.resume } : {}),
    ...(args.video === 'true'
      ? { recordVideo: { dir: path.join(out, 'video'), size: { width: 1280, height: 800 } } }
      : {}),
  }),
  page = await context.newPage();
page.setDefaultTimeout(15000);
process.once('SIGTERM', () => {
  (async () => {
    report.interruptedSignal = 'SIGTERM';
    log('external-signal', { signal: 'SIGTERM' });
    try {
      await capture('signal-checkpoint');
    } finally {
      await page.close();
    }
  })().catch((e) => console.error(String(e)));
});
const report = {
  label,
  started: new Date().toISOString(),
  freshSave: !args.resume,
  runtimeRoot: root,
  continuedFrom: args.resume,
  grants: 0,
  costBypasses: 0,
  actions: [],
  milestones: [],
  errors: [],
  gameConsole: [],
};
const priorReport = args['prior-report']
  ? JSON.parse(await fs.readFile(args['prior-report'], 'utf8'))
  : null;
// Early readiness failures can precede scenario metadata. Recover only recorded
// qualification evidence from ancestors, keeping the actual failed save as input.
if (priorReport && !priorReport.polarQualification) {
  let ancestor = priorReport;
  const seen = new Set();
  while (!ancestor.polarQualification && ancestor.continuationEvidence?.report) {
    const file = path.resolve(ancestor.continuationEvidence.report);
    if (seen.has(file) || seen.size >= 32) throw Error('Invalid qualification ancestry');
    seen.add(file);
    const bytes = await fs.readFile(file);
    ancestor = JSON.parse(bytes.toString('utf8'));
    if (ancestor.polarQualification?.completed) {
      priorReport.polarQualification = structuredClone(ancestor.polarQualification);
      report.inheritedQualification = {
        report: file,
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      };
    }
  }
}
if (priorReport?.polarQualification)
  report.polarQualification = structuredClone(priorReport.polarQualification);
if (priorReport)
  report.continuationEvidence = {
    report: path.resolve(args['prior-report']),
    previousFailure: priorReport.failure,
    sourceLabel: priorReport.label,
    startStage: args['late-start'],
  };
const started = Date.now();
const telemetrySessions = [];
let telemetryTimer;
async function flushTelemetry() {
  const session = await readTelemetry(page);
  if (session) {
    telemetrySessions[telemetrySessions.length - 1] = session;
    await fs.writeFile(
      path.join(out, 'telemetry.json'),
      JSON.stringify(telemetrySessions, null, 2)
    );
  }
}
async function observe() {
  const capabilities = await installTelemetry(page, {
    allowAtlasTravel: ['ore-loop', 'polar-ore'].includes(args.until),
  });
  telemetrySessions.push({ capabilities });
  report.capabilities = capabilities;
  return capabilities;
}
async function hashSources(dir) {
  const rows = {};
  for (const item of await fs.readdir(dir, { withFileTypes: true })) {
    const f = path.join(dir, item.name);
    if (item.isDirectory()) Object.assign(rows, await hashSources(f));
    else
      rows[path.relative(root, f)] = crypto
        .createHash('sha256')
        .update(await fs.readFile(f))
        .digest('hex');
  }
  return rows;
}
const provenance = {
  runnerSourceHashes: await hashSources(path.resolve('scripts/qa')),
  runnerHash: crypto
    .createHash('sha256')
    .update(await fs.readFile('scripts/playtest-progression.mjs'))
    .digest('hex'),
  started: new Date().toISOString(),
  node: process.version,
  chromium: execFileSync('/usr/bin/chromium-browser', ['--version'], { encoding: 'utf8' }).trim(),
  ffmpeg: execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0],
  sourceHashes: await hashSources(path.join(root, 'src')),
  inputSaveSha256: args.resume
    ? crypto
        .createHash('sha256')
        .update(await fs.readFile(args.resume))
        .digest('hex')
    : null,
  inputMode: 'normal keyboard/pointer/UI',
  clockMode: 'real time; no injected ticks',
  video: args.video === 'true',
  frozenRuntime: root !== process.cwd(),
};
report.runtimeSourceSha256 = crypto
  .createHash('sha256')
  .update(
    JSON.stringify(
      Object.entries(provenance.sourceHashes)
        .filter(([file]) => !file.includes('/tests/') && !/\.(spec|test)\./.test(file))
        .sort(([a], [b]) => a.localeCompare(b))
    )
  )
  .digest('hex');
await fs.writeFile(path.join(out, 'provenance.json'), JSON.stringify(provenance, null, 2));
await fs.mkdir(path.join(out, 'runner'), { recursive: true });
await fs.copyFile(
  'scripts/playtest-progression.mjs',
  path.join(out, 'runner/playtest-progression.mjs')
);
await fs.cp('scripts/qa', path.join(out, 'runner/qa'), { recursive: true });
page.on('pageerror', (error) => report.errors.push(error.message));
page.on('console', (message) => {
  if (
    ['warning', 'error'].includes(message.type()) ||
    /teleport|positioning player|failed to position/i.test(message.text())
  ) {
    if (report.gameConsole.length < 1000)
      report.gameConsole.push({ type: message.type(), text: message.text() });
    if (/teleport|failed to position/i.test(message.text())) console.log('GAME ' + message.text());
  }
});
function log(action, details = {}) {
  const row = { seconds: Math.round((Date.now() - started) / 100) / 10, action, ...details };
  report.actions.push(row);
  console.log(JSON.stringify(row));
}
async function state() {
  return page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      ip = '/src/stores/inventoryStore.ts',
      cp = '/src/stores/colonyStore.ts',
      mp = '/src/stores/machineStore.ts',
      pp = '/src/stores/productionStore.ts';
    const b = (await import(bp)).useBuildingStore(),
      inv = (await import(ip)).useInventoryStore(),
      colony = (await import(cp)).useColonyStore(),
      m = (await import(mp)).useMachineStore(),
      p = (await import(pp)).useProductionStore();
    const counts = {};
    for (const item of inv.items) counts[item.name] = (counts[item.name] || 0) + item.quantity;
    const playerPath = '/src/stores/playerStore.ts',
      player = (await import(playerPath)).usePlayerStore();
    const foot = window.scene.getMeshByName('playerFoot_' + player.selfPlayerId);
    const { chartAt } = await import('/src/models/terrain/PlanetTopology.ts');
    return {
      counts,
      app: JSON.parse(
        JSON.stringify((await import('/src/stores/appStore.ts')).useAppStore().$state)
      ),
      productionBusy: p.busy,
      utilityBusy: (await import('/src/stores/utilityStore.ts')).useUtilityStore().busy,
      origin: await (async () => {
        const o = (
          await import('/src/models/terrain/WorldManager.ts')
        ).default.getGlobalPlayerPosition();
        return { x: o.x, z: o.z };
      })(),
      spatial: await (async () => {
        const W = (await import('/src/models/terrain/WorldManager.ts')).default;
        const global = W.getGlobalPlayerPosition();
        const grid = W.getTerrainOrigin?.() ?? global;
        const anchor = W.getSpatialOrigin?.() ?? global;
        return {
          chart: W.terrainChart ?? 'raster',
          projected: typeof W.toTerrain === 'function',
          terrainOrigin: { x: grid.x, z: grid.z },
          engineOrigin: {
            x: anchor.x,
            z: anchor.z,
            ...(anchor.chart ? { chart: anchor.chart } : {}),
          },
          playerGeographic: (() => {
            const v = W.toGlobal(foot.position);
            return { x: v.x, y: v.y, z: v.z };
          })(),
        };
      })(),
      surfaceIceSpent: JSON.parse(JSON.stringify(inv.polarSpent ?? {})),
      irrigation: [...m.irrigation].map(([id, circuit]) => ({
        id,
        status: circuit.status,
        sourceId: circuit.source?.id ?? null,
        links: circuit.links.map((site) => site.id).sort(),
        drawn: circuit.drawn,
        litresPerMinute: circuit.litresPerMinute,
        depositKey: circuit.depositKey ?? null,
      })),
      sources: JSON.parse(
        JSON.stringify((await import('/src/stores/supplyStore.ts')).useSupplyStore().sources)
      ),
      replacements: JSON.parse(
        JSON.stringify((await import('/src/stores/supplyStore.ts')).useSupplyStore().replacements)
      ),
      quests: (await import('/src/stores/questStore.ts'))
        .useQuestStore()
        .objectives.map((q) => ({ id: q.id, complete: q.complete, optional: q.optional })),
      sites: b.placedBuildings.map((s) => ({
        id: s.id,
        blueprintId: s.blueprintId,
        position: s.position,
        globalPosition: s.globalPosition,
        geographicChart: s.globalPosition ? chartAt(s.globalPosition) : null,
        surfaceFrameVersion: s.surfaceFrameVersion,
        legacyCapAnchor: s.legacyCapAnchor,
      })),
      placing: b.isPlacing,
      canPlace: b.canPlace,
      earthworks: b.earthworksPreview,
      placementError: b.placementError,
      foot: { x: foot.position.x, y: foot.position.y, z: foot.position.z },
      grid: m.powerGridStats,
      colony: JSON.parse(JSON.stringify(colony.data)),
      production: JSON.parse(JSON.stringify(p.data)),
      interactions: player.interactions,
      view: {
        head: window.scene.getMeshByName('playerHead_' + player.selfPlayerId).rotation.asArray(),
        camera: window.scene.activeCamera.rotation.asArray(),
        cameraPosition: window.scene.activeCamera.position.asArray(),
        ground: window.terrainManager.sampleHeightAtEngine(foot.position.x, foot.position.z),
        average: window.average,
        forward: player.selfPlayer?.move?.forward,
        footYaw: foot.rotation.y,
        move: player.selfPlayer?.move,
        focus: document.activeElement?.tagName,
        locked: !!document.pointerLockElement,
      },
    };
  });
}
server.middlewares.stack.unshift({
  route: '/__playtest_state',
  handle: async (_req, res) => {
    try {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(await state()));
    } catch (e) {
      res.statusCode = 500;
      res.end(String(e));
    }
  },
});
server.middlewares.stack.unshift({
  route: '/__playtest_screen',
  handle: async (_req, res) => {
    try {
      res.setHeader('Content-Type', 'image/png');
      res.end(await page.screenshot());
    } catch (e) {
      res.statusCode = 500;
      res.end(String(e));
    }
  },
});
server.middlewares.stack.unshift({
  route: '/__playtest_navigation',
  handle: async (_req, res) => {
    try {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(await readOreNavigation(page)));
    } catch (error) {
      res.statusCode = 500;
      res.end(String(error));
    }
  },
});
async function waitState(predicate, timeout = 30000) {
  const limit = Date.now() + timeout;
  while (Date.now() < limit) {
    const snapshot = await state();
    if (predicate(snapshot)) return snapshot;
    await page.waitForTimeout(250);
  }
  throw new Error('Progression condition timed out: ' + predicate.toString());
}
async function freshPauseRequested() {
  if (args['pause-file'] && await fs.stat(args['pause-file']).catch(() => null)) {
    report.paused = true;
    report.pauseReason = 'Cooperative QA pause requested';
    return true;
  }
  return false;
}
async function capture(name) {
  await fs.mkdir(out, { recursive: true });
  const snapshot = await state();
  report.milestones.push({ name, seconds: (Date.now() - started) / 1000, ...snapshot });
  await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  await page.screenshot({
    path: path.join(out, `${String(report.milestones.length).padStart(2, '0')}-${name}.png`),
  });
  log('milestone', {
    name,
    resources: snapshot.counts,
    grid: snapshot.grid,
    settlers: snapshot.colony.settlers,
  });
  const saved = await context.storageState({ path: path.join(out, 'save.json'), indexedDB: true });
  await fs.mkdir(path.join(out, 'saves'), { recursive: true });
  await fs.writeFile(path.join(out, 'saves', name + '.json'), JSON.stringify(saved));
  return snapshot;
}
async function lock() {
  await page.locator('#canvas').focus();
  if (!(await page.evaluate(() => !!document.pointerLockElement))) {
    await page.locator('#canvas').click({ position: { x: 640, y: 400 } });
    await page.waitForFunction(() => !!document.pointerLockElement, null, { timeout: 3000 });
  }
}
async function aim(yaw, pitch) {
  await lock();
  for (let i = 0; i < 4; i++) {
    const actual = await page.evaluate(
      ({ yaw, pitch }) => {
        const head = window.scene.meshes.find((m) => m.name.startsWith('playerHead_')),
          foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
        const delta = Math.atan2(Math.sin(yaw - foot.rotation.y), Math.cos(yaw - foot.rotation.y)),
          tilt = pitch - head.rotation.x;
        const scale = 0.004 * (window.average || 1);
        window.dispatchEvent(
          new PointerEvent('pointermove', { movementX: delta / scale, movementY: tilt / scale })
        );
        return { yaw: foot.rotation.y, pitch: head.rotation.x };
      },
      { yaw, pitch }
    );
    await page.waitForTimeout(180);
    if (
      Math.abs(Math.atan2(Math.sin(yaw - actual.yaw), Math.cos(yaw - actual.yaw))) < 0.02 &&
      Math.abs(pitch - actual.pitch) < 0.02
    )
      break;
  }
}
async function aimPoint(point, height = 0) {
  for (let i = 0; i < 4; i++) {
    const view = await page.evaluate(
      ({ point, height }) => {
        const head = window.scene.meshes.find((m) => m.name.startsWith('playerHead_')),
          foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_')),
          camera = window.scene.activeCamera,
          origin = camera.globalPosition,
          ground = window.terrainManager.sampleHeightAtEngine(point.x, point.z);
        const yaw = Math.atan2(point.x - origin.x, point.z - origin.z),
          pitch = Math.atan2(
            origin.y - (ground?.y ?? point.y ?? head.position.y - 1.5) - height,
            Math.hypot(point.x - origin.x, point.z - origin.z)
          );
        return {
          yaw:
            foot.rotation.y +
            Math.atan2(Math.sin(yaw - camera.rotation.y), Math.cos(yaw - camera.rotation.y)),
          pitch: head.rotation.x + pitch - camera.rotation.x,
        };
      },
      { point, height }
    );
    await aim(view.yaw, view.pitch);
  }
}
async function localPoint(point) {
  if (point.local) return point;
  return page.evaluate(async (point) => {
    const cp = '/src/stores/colonyStore.ts',
      wp = '/src/models/terrain/WorldManager.ts',
      sp = '/src/models/machines/Spatial.ts';
    const frame = (await import(cp)).useColonyStore().data.waterFrame,
      W = (await import(wp)).default,
      origin = W.getGlobalPlayerPosition();
    let local;
    if (typeof W.getSpatialOrigin === 'function' && frame?.origin) {
      const topologyPath = '/src/models/terrain/PlanetTopology.ts';
      const { chartAt, projectTerrain, unprojectTerrain } = await import(topologyPath);
      const chart = frame.origin.chart ?? chartAt(frame.origin);
      const anchor = projectTerrain(frame.origin, chart);
      const geographic = unprojectTerrain({ x: anchor.x + point.x, z: anchor.z + point.z }, chart);
      local = W.toEngine({ x: geographic.x, y: point.y || 0, z: geographic.z });
    } else
      local = (await import(sp)).localPosition(
        { x: point.x + frame.origin.x, y: point.y || 0, z: point.z + frame.origin.z },
        origin
      );

    // Vector3 coordinates are accessors, not enumerable own properties.
    return { ...point, x: local.x, y: local.y, z: local.z, local: true };
  }, point);
}
async function movementState() {
  return page.evaluate(() => {
    const f = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
    return {
      foot: { x: f.position.x, y: f.position.y, z: f.position.z },
      view: { footYaw: f.rotation.y },
    };
  });
}
async function walkTo(goal) {
  goal = await localPoint(goal);
  const waypoints = await page.evaluate(async (goal) => {
    const n = '/src/models/machines/GroundNavigation.ts',
      r = '/src/models/building/BuildRegistry.ts',
      b = '/src/stores/buildingStore.ts';
    const { planGroundRoute, planDockRoute } = await import(n),
      { BuildRegistry } = await import(r),
      sites = (await import(b)).useBuildingStore().placedBuildings;
    const foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
    const nav = (await import('/src/services/RoverService.ts')).sceneGroundNavigation(window.scene);
    const W = (await import('/src/models/terrain/WorldManager.ts')).default;
    const sample = (p) => nav.ground.sample(W.toGlobal({ x: p.x, y: 0, z: p.z }));
    // Terr-A can walk across a landing deck or foundation. A rover dock envelope
    // must not turn the platform beneath an atlas arrival into an impassable wall.
    // Live character collision still decides whether each keyboard step succeeds.
    const obstacles = sites
      .filter((s) => !['hauler_01', 'landing_pad_01', 'terrain_pad_01'].includes(s.blueprintId))
      .map((s) => ({
        id: s.id,
        x: s.position.x,
        z: s.position.z,
        radius: BuildRegistry.getById(s.blueprintId).footprintRadius,
      }));
    const from = { x: foot.position.x, y: foot.position.y, z: foot.position.z },
      environment = {
        sample,
        obstacles: [
          ...obstacles,
          ...nav.ground.obstacles
            .filter((o) => o.id !== 'player')
            .map((o) => {
              const p = W.toEngine({ x: o.x, y: 0, z: o.z });
              return { ...o, x: p.x, z: p.z };
            }),
        ],
        profile: { radius: 0.65, clearance: 0.2, speed: 2, maxGrade: 0.45 },
      };
    const route = goal.radius
      ? planDockRoute(
          from,
          { x: goal.x, z: goal.z, radius: Math.max(0, goal.radius - 0.75) },
          environment
        )
      : planGroundRoute(from, { ...goal, y: sample(goal) ?? foot.position.y }, environment);
    if (route.status !== 'ready') throw new Error('Walking route: ' + route.reason);
    return route.points.slice(1);
  }, goal);
  log('walk', { goal, waypoints });
  for (const waypoint of waypoints) {
    let stalled = 0;
    try {
      for (let i = 0; i < 240; i++) {
        const s = await movementState(),
          distance = Math.hypot(waypoint.x - s.foot.x, waypoint.z - s.foot.z);
        if (distance < 0.65) break;
        const yaw = Math.atan2(waypoint.x - s.foot.x, waypoint.z - s.foot.z);
        const error = Math.abs(
          Math.atan2(Math.sin(yaw - s.view.footYaw), Math.cos(yaw - s.view.footYaw))
        );
        if (error > 0.08) {
          await page.keyboard.up('KeyW');
          await aim(yaw, 0.1);
        }
        await page.keyboard.down('KeyW');
        await page.waitForTimeout(distance < 1.5 ? 100 : 220);
        const after = await movementState(),
          travel = Math.hypot(after.foot.x - s.foot.x, after.foot.z - s.foot.z);
        stalled = travel < 0.015 ? stalled + 1 : 0;
        if (stalled === 8) {
          log('walk-hop', { foot: after.foot, view: after.view });
          await page.keyboard.press('Space');
        }
        if (stalled > 24)
          throw new Error('Walking blocked: ' + JSON.stringify({ goal, waypoint, state: after }));
        if (i > 0 && i % 40 === 0)
          log('walk-progress', { waypoint, distance, foot: s.foot, view: s.view });
        if (i === 239) throw new Error('Walking did not reach waypoint');
      }
    } finally {
      await page.keyboard.up('KeyW');
    }
  }
}

let gathered = 0,
  patch = args.resume ? 8 : 0;
async function gather(amount) {
  const before = (await state()).counts.Regolith || 0,
    target = before + amount;
  log('gather-start', { amount });
  patch++;
  await walkTo({ x: 14 + (patch % 8) * 6, z: -15 + Math.floor(patch / 8) * 7 });
  for (let attempts = 0; attempts < amount * 5 + 20; attempts++) {
    if (await page.getByTestId('machine-menu-overlay').isVisible()) await closeMachine();
    const s = await state();
    if ((s.counts.Regolith || 0) >= target) {
      log('gather-complete', { amount, attempts });
      return;
    }
    if (attempts > 0 && attempts % 6 === 0) {
      patch++;
      await walkTo({ x: 14 + (patch % 8) * 6, z: -15 + Math.floor(patch / 8) * 7 });
    }
    const pitch = await page.evaluate(() => {
      const head = window.scene.meshes.find((m) => m.name.startsWith('playerHead_')),
        foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
      const ground = window.terrainManager.sampleHeightAtEngine(foot.position.x, foot.position.z);
      return Math.atan2(head.position.y - (ground?.y ?? foot.position.y), 4);
    });
    await aim(gathered * 2.399963, pitch);
    await page.waitForTimeout(820);
    const aimState = await state();
    if (aimState.interactions.some((i) => i.key === 'F' && i.text.startsWith('Collect Regolith')))
      await page.keyboard.press('KeyF');
    gathered++;
    if (attempts % 10 === 0 || attempts < 3) {
      const now = await state();
      log('gather-progress', {
        regolith: now.counts.Regolith || 0,
        interactions: now.interactions,
        view: now.view,
      });
    }
  }
  throw new Error('Gathering failed to make progress');
}
async function openHub() {
  await page.locator('#canvas').focus();
  await page.keyboard.press('Shift+KeyB');
  await page.getByTestId('build-menu-overlay').waitFor({ state: 'visible' });
}
async function closeHub() {
  await page.keyboard.press('Escape');
  await page.getByTestId('build-menu-overlay').waitFor({ state: 'hidden' });
}
async function planFor(id) {
  return page.evaluate(async (id) => {
    const p = '/src/models/machines/Progression.ts',
      ip = '/src/stores/inventoryStore.ts',
      r = '/src/models/building/CraftingRecipe.ts';
    const counts = {};
    for (const item of (await import(ip)).useInventoryStore().items)
      counts[item.name] = (counts[item.name] || 0) + item.quantity;
    const materials = (await import('/src/stores/materialStore.ts')).useMaterialStore();
    for (const source of materials.sources())
      for (const [item, q] of Object.entries(
        (await import('/src/stores/productionStore.ts')).useProductionStore().data.units[source.id]
          ?.stock ?? {}
      )) {
        const name = (await import('/src/models/machines/Production.ts')).productionItem(item).name;
        counts[name] = (counts[name] ?? 0) + q;
      }
    const plan = (await import(p)).planConstruction(id, counts),
      recipes = (await import(r)).CraftingRegistry;
    return {
      ...plan,
      steps: plan.steps.map((step) => ({ ...step, name: recipes.getById(step.recipeId).name })),
    };
  }, id);
}
async function collectBuffered(amount) {
  let needed = amount;
  const snapshot = await state();
  const sources = Object.entries(snapshot.production.units)
    .filter(
      ([id, u]) =>
        (u.stock.regolith || 0) > 0 &&
        snapshot.sites.some(
          (s) => s.id === id && ['excavator_01', 'storage_depot_01'].includes(s.blueprintId)
        )
    )
    .sort((a, b) => b[1].stock.regolith - a[1].stock.regolith);
  for (const [id, u] of sources) {
    if (!u.stock.regolith) continue;
    await inspect(id);
    const current = await state(),
      beforeTransfer = current.counts.Regolith || 0;
    const hauling = Object.values(current.production.units).some((u) => u.sourceId === id);
    const quantity = Math.min(
      needed,
      Math.max(0, (current.production.units[id]?.stock.regolith || 0) - (hauling ? 4 : 0))
    );
    if (!quantity) {
      await closeMachine();
      continue;
    }
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel.getByRole('combobox', { name: 'Resource', exact: true }), 'regolith');
    await panel.getByRole('spinbutton', { name: 'Quantity', exact: true }).fill(String(quantity));
    await panel.getByRole('button', { name: 'Collect to inventory', exact: true }).click();
    await page.waitForTimeout(200);
    await closeMachine();
    const after = await state();
    if ((after.counts.Regolith || 0) - beforeTransfer < quantity) {
      log('buffer-changed', { id, quantity });
      continue;
    }
    log('collect-buffer', { id, quantity });
    needed -= quantity;
    if (needed <= 0) break;
  }
  return needed;
}
async function fund(id) {
  for (let pass = 0; pass < 3; pass++) {
    const plan = await planFor(id);
    if (Object.keys(plan.gather).some((name) => name !== 'Regolith'))
      throw new Error('Unexpected inaccessible feedstock ' + JSON.stringify(plan));
    if (plan.gather.Regolith) {
      const needed = await collectBuffered(plan.gather.Regolith);
      if (needed) await gather(needed);
    }
    if (plan.steps.length) {
      await openHub();
      await page.getByTestId('tab-craft').click();
      for (const step of plan.steps) {
        await page.getByRole('searchbox').fill(step.name);
        await page.getByRole('spinbutton', { name: 'Craft batches' }).fill(String(step.batches));
        await page.getByTestId(`craft-button-${step.recipeId}`).click();
        await page.getByTestId('craft-feedback-toast').filter({ hasText: 'Crafted' }).waitFor();
        log('craft', { recipe: step.recipeId, batches: step.batches });
      }
      await closeHub();
    }
    if (
      await page.evaluate(async (id) => {
        const p = '/src/stores/buildingStore.ts',
          r = '/src/models/building/BuildRegistry.ts';
        return (await import('/src/stores/materialStore.ts'))
          .useMaterialStore()
          .canFund((await import(r)).BuildRegistry.getById(id).resourceCost);
      }, id)
    )
      return;
  }
  throw new Error('Funding did not converge for ' + id);
}
async function build(id, point, beforeConfirm) {
  const target = await localPoint(point),
    already = (await state()).sites.find(
      (s) =>
        s.blueprintId === id && Math.hypot(s.position.x - target.x, s.position.z - target.z) < 3
    );
  if (already) return already.id;
  await fund(id);
  point = await localPoint(point);
  for (let attempt = 0; attempt < 5; attempt++) {
    // Gathering extra earthworks fill can move the player away from the preview.
    // Re-establish a normal placement approach on every funded retry.
    const current = await state();
    if (Math.hypot(point.x - current.foot.x, point.z - current.foot.z) > 14)
      await walkTo({ ...point, radius: 10 });
    const before = (await state()).sites.length;
    await openHub();
    await page.getByTestId('tab-build').click();
    await page.getByRole('searchbox').fill('');
    // This walk-up playthrough aims the shoulder ghost with the player's crosshair.
    const card = page.getByTestId(`blueprint-card-${id}`);
    await card.getByRole('button', { name: /^(Place )?on foot$/i }).click();
    await aimPoint(point);
    await page.waitForTimeout(700);
    const s = await state();
    if (!s.canPlace) {
      const terrainCost = s.earthworks.regolithNeeded || 0,
        buildCost = await page.evaluate(async (id) => {
          const p = '/src/models/building/BuildRegistry.ts';
          return (await import(p)).BuildRegistry.getById(id).resourceCost.Regolith || 0;
        }, id),
        needed = terrainCost + buildCost,
        have = await page.evaluate(async () =>
          (await import('/src/stores/materialStore.ts')).useMaterialStore().count('Regolith')
        );
      if (needed > have) {
        await page.keyboard.press('KeyX');
        await gather(needed - have + 2);
        continue;
      }
      await page.screenshot({ path: path.join(out, `blocked-${id}.png`) });
      throw new Error(
        'Placement blocked for ' +
          id +
          ' ' +
          JSON.stringify({
            point,
            foot: s.foot,
            earthworks: s.earthworks,
            counts: s.counts,
            view: await page.evaluate(() => ({
              head: window.scene.meshes
                .find((m) => m.name.startsWith('playerHead_'))
                .rotation.asArray(),
              foot: window.scene.meshes
                .find((m) => m.name.startsWith('playerFoot_'))
                .rotation.asArray(),
              camera: window.scene.activeCamera.rotation.asArray(),
              ghost: window.scene.transformNodes
                .filter((n) => n.name.startsWith('ghost_') && n.name.endsWith('_root'))
                .map((n) => n.position.asArray()),
            })),
          })
      );
    }
    if (beforeConfirm) await beforeConfirm(s);
    await page.keyboard.press('KeyF');
    await waitState((s) => s.sites.length > before, 5000);
    const built = (await state()).sites.at(-1);
    log('build', { blueprint: id, id: built.id, position: built.position });
    return built.id;
  }
  throw new Error('Earthworks funding failed for ' + id);
}
async function inspect(id) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const s = await state(),
      site = s.sites.find((site) => site.id === id);
    const mobile = site.blueprintId === 'hauler_01';
    const current = mobile
      ? await page.evaluate((id) => {
          const root = window.scene.getTransformNodeByName(`placed_${id}_root`);
          if (!root) return null;
          const p = root.getAbsolutePosition();
          return { x: p.x, y: p.y, z: p.z };
        }, id)
      : site.position;
    const position = current ?? site.position;
    const radius = await page.evaluate(
      async (blueprint) =>
        Math.max(
          4.7,
          (await import('/src/models/building/BuildRegistry.ts')).BuildRegistry.getById(blueprint)
            .footprintRadius + 1
        ),
      site.blueprintId
    );
    if (Math.hypot(position.x - s.foot.x, position.z - s.foot.z) > radius + 0.5)
      await walkTo({ ...position, radius, local: true });
    for (const height of [0.8, 1.5, 0.3]) {
      const target = mobile
        ? await page.evaluate((id) => {
            const p = window.scene
              .getTransformNodeByName(`placed_${id}_root`)
              .getAbsolutePosition();
            return { x: p.x, y: p.y, z: p.z };
          }, id)
        : position;
      await aimPoint(target, height);
      await page.waitForTimeout(250);
      await page.keyboard.press('KeyF');
      if (await page.getByTestId('machine-menu-overlay').isVisible()) {
        const active = await page.evaluate(
          async () =>
            (await import('/src/stores/machineStore.ts')).useMachineStore().activeBuildingId
        );
        if (active === id) return;
        await closeMachine();
      }
    }
    if (!mobile) break;
  }
  throw new Error('Building console not reached: ' + JSON.stringify({ id, state: await state() }));
}

async function closeMachine() {
  await page.getByTestId('machine-close-button').click();
}
try {
  await page.goto(`http://127.0.0.1:${args.port || 4182}/?quality=low`, {
    waitUntil: 'domcontentloaded',
    timeout: 90000,
  });
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => window.__GAME_DEBUG__?.getState().isPlayerSpawned, null, {
    timeout: 90000,
  });
  await page.evaluate(async () => {
    const p = '/src/stores/performanceStore.ts';
    (await import(p)).usePerformanceStore().setMode('low');
  });
  await waitState((s) => !s.app.isWorldLoading, 90000);
  // Spawn readiness precedes streamed neighbours needed by local route/build probes.
  await page.waitForFunction(
    () => {
      const foot = window.scene?.meshes.find((m) => m.name.startsWith('playerFoot_'));
      return (
        foot &&
        [-48, 0, 48].every((dx) =>
          [-48, 0, 48].every((dz) =>
            Number.isFinite(
              window.terrainManager?.sampleHeightAtEngine(
                foot.position.x + dx,
                foot.position.z + dz
              )?.y
            )
          )
        )
      );
    },
    null,
    { timeout: 90000 }
  );
  await observe();
  telemetryTimer = setInterval(() => flushTelemetry().catch(() => {}), 5000);
  await capture(args.resume ? 'resumed-fresh-save' : 'fresh-save');
  if (args.until === 'ui-followup') {
    await runUiFollowup({
      page,
      state,
      capture,
      inspect,
      closeMachine,
      openHub,
      closeHub,
      report,
      priorReport,
      log,
    });
  } else if (args.until === 'polar-route') {
    report.polarQualification = structuredClone(priorReport.polarQualification);
    report.polarOre = structuredClone(priorReport.polarOre);
    const roverId = report.polarOre.regions.north.rover;
    report.routeDiagnostic = await readPolarRouteDiagnostic(page, roverId);
    await capture('read-only-dock-diagnostic');
    report.completed = true;
  } else if (args.until === 'polar-ore') {
    await runPolarOre({
      page,
      state,
      waitState,
      capture,
      build,
      walkTo,
      aimPoint,
      inspect,
      closeMachine,
      openHub,
      closeHub,
      report,
      priorReport,
      log,
      localPoint,
      started,
      observe,
      flushTelemetry,
    });
  } else if (args.until === 'polar-qualification') {
    await runPolarQualification({
      page,
      state,
      capture,
      report,
      priorReport,
      inputSave: args.resume ? JSON.parse(await fs.readFile(args.resume, 'utf8')) : null,
      inputSaveSha256: provenance.inputSaveSha256,
    });
  } else if (args.until === 'ore-resume') {
    await runOreResume({
      page,
      state,
      waitState,
      capture,
      inspect,
      closeMachine,
      aimPoint,
      report,
      priorReport,
      log,
      started,
      build,
      walkTo,
      openHub,
      closeHub,
    });
  } else if (args.until === 'ore-loop') {
    await runOreLoop({
      page,
      state,
      waitState,
      capture,
      build,
      walkTo,
      aimPoint,
      inspect,
      closeMachine,
      openHub,
      closeHub,
      report,
      priorReport,
      log,
      localPoint,
      started,
      observe,
    });
  } else if (args.until === 'late-finish') {
    await runLateFinish({
      page,
      state,
      waitState,
      capture,
      build,
      walkTo,
      aimPoint,
      inspect,
      closeMachine,
      openHub,
      closeHub,
      log,
      report,
      localPoint,
      started,
      priorReport,
    });
  } else if (args.until === 'late-review') {
    await runLateReview({
      page,
      state,
      waitState,
      capture,
      build,
      walkTo,
      aimPoint,
      inspect,
      closeMachine,
      openHub,
      closeHub,
      log,
      report,
      localPoint,
      started,
      priorReport,
    });
  } else if (args.until === 'late-game') {
    await runLateGame({
      page,
      state,
      waitState,
      capture,
      build,
      walkTo,
      aimPoint,
      inspect,
      closeMachine,
      openHub,
      closeHub,
      log,
      report,
      localPoint,
      started,
      observe,
      flushTelemetry,
      priorReport,
      startStage: args['late-start'],
    });
  } else if (args.until === 'fresh-automation' && priorReport?.freshAutomation) {
    await runFreshAutomation({ page, state, waitState, capture, build, inspect, closeMachine,
      openHub, closeHub, walkTo, report, priorReport, log, observe, repeat: args['fresh-recheck'] === 'true', constructionProof: args['fresh-construction'] === 'true', prepareService: args['fresh-service'] === 'true', atlasDiagnostic: args['fresh-atlas-diagnostic'] === 'true', expansionPoint: { x: Number(args['fresh-expansion-x'] ?? -36), z: Number(args['fresh-expansion-z'] ?? 18) }, gather, pauseRequested: freshPauseRequested }, priorReport.freshAutomation.ids);
  } else if (args.until === 'verify') {
    await waitState(
      (s) =>
        s.colony.settlers > 0 &&
        s.production.hauled >= 4 &&
        s.quests.every((q) => q.optional || q.complete),
      15000
    );
    await openHub();
    await capture('verified-colony-guide');
    report.completed = true;
  } else {
    if (args.until === 'fresh-automation') {
      const before = await state();
      await page.locator('#canvas').focus();
      await page.keyboard.press('KeyT');
      await page.getByTestId('ore-survey-panel').waitFor({ state: 'visible' });
      await page.getByTestId('ore-survey-button').click();
      const after = await waitState((s) => !s.productionBusy && Object.keys(s.production.ore?.deposits ?? {}).length > 0, 15000);
      if (JSON.stringify(before.counts) !== JSON.stringify(after.counts) ||
          Object.values(after.production.ore.deposits).some((d) => d.spent !== 0))
        throw Error('Fresh survey unexpectedly granted or spent ore.');
      report.freshSurvey = { discoveries: Object.keys(after.production.ore.deposits).length,
        grants: 0, before: before.counts, after: after.counts };
      await closeMachine();
      await page.getByTestId('ore-survey-panel').waitFor({ state: 'hidden' });
      await capture('fresh-ore-survey');
    }
    const existing = (await state()).sites;
    let rep = existing.find((s) => s.blueprintId === 'replicator_01')?.id;
    if (!rep) {
      await gather(3);
      rep = await build('replicator_01', { x: -7, z: 6 });
      await capture('replicator');
    }
    if (!existing.some((s) => s.blueprintId === 'solar_array_01')) {
      await build('solar_array_01', { x: -12, z: -2 });
      await capture('first-power');
    }
    const excavator =
      existing.find((s) => s.blueprintId === 'excavator_01')?.id ||
      (await build('excavator_01', { x: 8, z: 6 }));
    await capture('first-collector');
    if (args.until === 'collector') {
      report.completed = true;
    } else {
      if (args.until === 'fresh-automation' &&
          !existing.some((s) => s.blueprintId === 'storage_depot_01')) {
        if (!(await state()).colony.disabled[excavator]) {
          await waitState((s) => (s.production.units[excavator]?.stock.regolith ?? 0) >= 6, 60000);
          await inspect(excavator);
          await page.locator('#machine-manage').click();
          await page.getByTestId('status-power-toggle').click();
          await waitState((s) => s.colony.disabled[excavator] === true, 5000);
          await closeMachine();
        }
        log('quarry-paused-for-logistics-setup', { miner: excavator });
      }
      const storage =
        existing.find((s) => s.blueprintId === 'storage_depot_01')?.id ||
        (await build('storage_depot_01', args.until === 'fresh-automation'
          ? { x: -24, z: 18 } : { x: 0, z: 12 }));
      if (!(await state()).production.completed.refine_iron) {
        await gather(3);
        await inspect(rep);
        const panel = page.getByTestId('production-panel');
        await chooseOption(panel.getByRole('combobox', { name: 'Resource', exact: true }), 'regolith');
        await panel.getByRole('spinbutton', { name: 'Quantity', exact: true }).fill('3');
        await panel.getByRole('button', { name: 'Load from inventory' }).click();
        await panel.getByRole('button', { name: 'Save batch order' }).click();
        await closeMachine();
        await waitState((s) => s.production.completed.refine_iron >= 1, 35000);
      }
      const panel = page.getByTestId('production-panel');
      const truck =
        existing.find((s) => s.blueprintId === 'hauler_01')?.id ||
        (await build('hauler_01', args.until === 'fresh-automation' ? { x: 20, z: -12 } : { x: 12, z: -2 }));
      if (args.until !== 'fresh-automation' && !(await state()).production.units[truck]?.sourceId) {
        await inspect(truck);
        await chooseOption(panel.getByRole('combobox', { name: 'Pickup buffer', exact: true }), excavator);
        await chooseOption(panel.getByRole('combobox', { name: 'Drop-off buffer', exact: true }), storage);
        await chooseOption(panel.getByRole('combobox', { name: 'Cargo resource', exact: true }), 'regolith');
        await panel.getByRole('button', { name: 'Save transport route' }).click();
        await closeMachine();
      }
      if (args.until !== 'fresh-automation') {
        await waitState((s) => s.production.hauled >= 4, 120000);
        await capture('first-physical-logistics');
      }
      if (args.until === 'fresh-automation') {
        await runFreshAutomation({ page, state, waitState, capture, build, inspect, closeMachine,
          openHub, closeHub, walkTo, report, priorReport, log, observe, repeat: args['fresh-recheck'] === 'true', constructionProof: args['fresh-construction'] === 'true', prepareService: args['fresh-service'] === 'true', atlasDiagnostic: args['fresh-atlas-diagnostic'] === 'true', expansionPoint: { x: Number(args['fresh-expansion-x'] ?? -36), z: Number(args['fresh-expansion-z'] ?? 18) }, gather, pauseRequested: freshPauseRequested },
          { processor: rep, miner: excavator, storage, rover: truck });
      } else if (args.until === 'automation') {
        report.completed = true;
      } else {
        await walkTo({ x: -10, z: -7 });
        await build('solar_array_01', { x: -22, z: -2 });
        await build('rover_pad_01', { x: 22, z: 6 });
        await capture('funded-service-depot');
        await build('solar_array_01', { x: -22, z: -12 });
        await build('solar_array_01', { x: -12, z: -12 });
        const ice = await page.evaluate(async () => {
          const p = '/src/stores/colonyStore.ts',
            c = (await import(p)).useColonyStore(),
            candidates = [];
          const bp = '/src/stores/buildingStore.ts',
            sp = '/src/models/machines/Spatial.ts';
          const existingPump = (await import(bp))
            .useBuildingStore()
            .placedBuildings.find((s) => s.blueprintId === 'water_extractor_01');
          if (existingPump)
            return (await import(sp)).resourcePosition(existingPump.position, c.waterContext());
          for (let x = 0; x <= 24; x += 12)
            for (let z = 24; z <= 48; z += 12) {
              const wp = '/src/models/terrain/WorldManager.ts',
                origin = (await import(wp)).default.getGlobalPlayerPosition(),
                frame = c.data.waterFrame;
              const ice = c.surveyWater({
                x: x + frame.origin.x - origin.x,
                z: z + frame.origin.z - origin.z,
              });
              if (ice.left >= 30) candidates.push({ x, z, left: ice.left });
            }
          return candidates.sort(
            (a, b) => Math.hypot(a.x, a.z - 24) - Math.hypot(b.x, b.z - 24)
          )[0];
        });
        if (!ice) throw new Error('No durable ice supply near base');
        await walkTo({ x: ice.x - 7, z: ice.z - 8 });
        await build('water_extractor_01', ice);
        await build('water_tank_01', { x: ice.x + 6, z: ice.z });
        await build('hydroponics_01', { x: ice.x + 6, z: ice.z + 7 });
        await capture('food-and-water');
        await walkTo({ x: -14, z: 4 });
        await build('habitat_dome_01', { x: -14, z: 15 });
        await walkTo({ x: -24, z: 5 });
        await build('commons_01', { x: -24, z: 15 });
        await walkTo({ x: 7, z: 10 });
        await build('landing_pad_01', { x: 14, z: 19 });
        await capture('arrival-ready');
        await waitState((s) => s.colony.settlers > 0, 180000);
        await capture('first-resident');
        report.completed = true;
      }
    }
  }
} catch (error) {
  report.failure = error.stack || String(error);
  log('failure', { message: String(error) });
  try {
    await capture('failure');
  } catch (error) {
    log('capture-failed', { message: String(error) });
  }
} finally {
  clearInterval(telemetryTimer);
  try {
    await flushTelemetry();
  } catch {}
  report.elapsedSeconds = (Date.now() - started) / 1000;
  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  await context.close();
  if (args.video === 'true') {
    report.video = path.relative(out, await page.video().path());
    await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  }
  await browser.close();
  await server.close();
  console.log('REPORT ' + path.join(out, 'report.json'));
}
if (!report.completed) process.exitCode = 1;
