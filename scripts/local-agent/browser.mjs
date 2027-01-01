#!/usr/bin/env node
// Persistent, local-only player client. The model never receives an eval or save-edit tool.
import { createControls } from './controls.mjs';
import { createGoalControl } from './goal-control.mjs';
import { createGoalSession } from './goal-session.mjs';
import { consumeCampaignResumeIntent } from './campaign.mjs';
import { readSocialSnapshot, compactSocialSnapshot, sendSocialChat, sendSocialEmote } from './social-ui.mjs';
import { readQuestSnapshot } from './quests.mjs';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  localURL,
  mapDistance,
  mapDelta,
  validateAction,
  within,
  buildAllowed,
  progressTracker,
  allowedWhilePaused,
  guardInteraction,
  guardPlayerButton,
  readonlyInspectorButtons,
  walkKey,
  cachedAutopilot,
  cachedWalk,
  interactionSnapshot,
  identitySnapshot,
} from './contract.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data =
  process.env.TERRAFORM_AGENT_DATA || path.join(homedir(), '.local/share/terraform-colony-agent');
const config = JSON.parse(await fs.readFile(path.join(data, 'config.json'), 'utf8'));
const base = localURL(config.game);
await fs.mkdir(path.join(data, 'evidence'), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path.join(data, 'research.sqlite'));
db.exec(`CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, at TEXT NOT NULL, run TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS event_kind ON events(kind,at);`);
const run = new Date().toISOString().replace(/[:.]/g, '-');
const log = (kind, value) =>
  db
    .prepare('INSERT INTO events(at,run,kind,value) VALUES(?,?,?,?)')
    .run(new Date().toISOString(), run, kind, JSON.stringify(value));
const source = await fs.readFile(fileURLToPath(import.meta.url));
const qaEvidence = config.qaEvidence === true;
if (qaEvidence) await fs.mkdir(path.join(data, 'evidence/video'), { recursive: true, mode: 0o700 });
const context = await chromium.launchPersistentContext(path.join(data, 'browser'), {
  executablePath: config.chromium || '/usr/bin/chromium-browser',
  headless: true,
  viewport: { width: 1280, height: 800 },
  serviceWorkers: 'block',
  ...(qaEvidence ? { recordVideo: { dir: path.join(data, 'evidence/video') } } : {}),
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=gl-egl',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ],
});
if (qaEvidence) await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
let disposed = false;
async function disposeContext() {
  if (disposed) return;
  disposed = true;
  if (qaEvidence)
    await context.tracing
      .stop({ path: path.join(data, 'evidence/controller-trace.zip') })
      .catch(() => {});
  await context.close();
}
let shutdown = async () => {
  await disposeContext().catch(() => {});
  db.close();
  process.exit();
};
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void shutdown());
const bridge = await build({
  entryPoints: [path.join(root, 'scripts/qa/colony-browser.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
});
await context.addInitScript({ content: bridge.outputFiles[0].text });
const missing = new Set(),
  denied = new Set();
const manifest = JSON.parse(await fs.readFile(path.join(data, 'terrain/manifest.json'), 'utf8'));
await context.route('**/*', async (route) => {
  const url = new URL(route.request().url());
  if (url.origin === base.origin) return route.continue();
  const tile = /^\/mars\/(patch_\d+_\d+\.raw)$/.exec(url.pathname);
  if (url.origin === 'https://ashmartian.com' && tile) {
    try {
      const bytes = await fs.readFile(path.join(data, 'terrain', tile[1]));
      if (
        bytes.length !== 32768 ||
        createHash('sha256').update(bytes).digest('hex') !== manifest[tile[1]]
      )
        throw Error('Missing or invalid terrain pack member.');
      return route.fulfill({
        status: 200,
        body: bytes,
        contentType: 'application/octet-stream',
        headers: { 'access-control-allow-origin': '*' },
      });
    } catch {
      if (!missing.has(tile[1]))
        log('incident', {
          category: 'offline-coverage',
          observed: 'Required Mars tile unavailable',
          tile: tile[1],
        });
      missing.add(tile[1]);
    }
  } else if (!denied.has(url.origin + url.pathname)) {
    denied.add(url.origin + url.pathname);
    log('blocked-network', { url: url.origin + url.pathname });
  }
  return route.abort('blockedbyclient');
});
const page = context.pages()[0] || (await context.newPage());
page.setDefaultTimeout(15000);
page.on('pageerror', (error) => log('page-error', { message: error.message }));
await page.goto(base.href, {
  waitUntil: 'domcontentloaded',
  timeout: 120000,
});
await page.getByRole('button', { name: /play with friends/i }).click();
await page.getByLabel('Your callsign').fill(config.callsign || 'Hermes local QA');
await page.getByLabel('Join code').fill(config.code);
await page.getByRole('button', { name: 'Join colony', exact: true }).click({ noWaitAfter: true });
async function ready() {
  await page.waitForFunction(
    () =>
      window.__GAME_DEBUG__?.getState().isPlayerSpawned &&
      !window.__GAME_DEBUG__.getState().isWorldLoading,
    null,
    { timeout: 180000 }
  );
  await page.locator('#loading_overlay').waitFor({ state: 'hidden', timeout: 90000 });
}
const startupPoll = setInterval(() => {
  void page
    .evaluate(() => ({
      url: location.href,
      ui: document.body.innerText.slice(0, 1200),
      game: window.__GAME_DEBUG__?.getState(),
    }))
    .then((s) => fs.writeFile(path.join(data, 'startup.json'), JSON.stringify(s, null, 2)))
    .catch(() => {});
}, 10000);
try {
  await ready();
} catch (error) {
  await page
    .screenshot({ path: path.join(data, 'evidence', run + '-startup-failure.png') })
    .catch(() => {});
  await disposeContext();
  throw error;
} finally {
  clearInterval(startupPoll);
}
// Only install observation instrumentation; all gameplay writes remain normal UI actions.
const instrument = () => {
  window.__localFrames = [];
  let last = performance.now();
  function frame(now) {
    const xs = window.__localFrames;
    xs.push(now - last);
    last = now;
    if (xs.length > 240) xs.shift();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  const guardTimer = setInterval(() => {
    if (!window.__GAME_DEBUG__) return;
    clearInterval(guardTimer);
    for (const [key, value] of Object.entries(window.__GAME_DEBUG__))
      if (typeof value === 'function' && !key.startsWith('get'))
        window.__GAME_DEBUG__[key] = () => {
          throw Error('Developer mutations are disabled for the local player.');
        };
  }, 50);
};
await context.addInitScript(instrument);
await page.evaluate(instrument);
const identityScript = 'window.__localIdentitySnapshot = ' + identitySnapshot.toString() + ';';
await context.addInitScript({ content: identityScript });
await page.evaluate(identityScript);
let serial = 0;
async function state() {
  const snapshot = await page.evaluate(() => {
    const stores = window.__colonyStores(),
      g = window.__GAME_DEBUG__.getState();
    const inv = stores.get('inventory'),
      b = stores.get('building'),
      p = stores.get('production'),
      c = stores.get('colony'),
      access = stores.get('materials')?.accessSnapshot(),
      ship = stores.get('personal-starship'),
      nav = stores.get('navigation');
    const { x, z } = g.playerPosition
      ? window.__colonyGeographic(g.playerPosition)
      : g.geographicOrigin;
    const position = { x, z };
    const sites = b.placedBuildings.map((s) => {
      const point = s.globalPosition ?? window.__colonyGeographic(s.position);
      return {
        id: s.id,
        blueprint: s.blueprintId,
        x: point.x,
        z: point.z,
        owned: !!inv.currentPlayerId && s.placedByPlayerId === inv.currentPlayerId,
      };
    });
    const owned = sites.filter((s) => s.owned).map((s) => s.id);
    const pack =
      inv.items?.map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        equipped: !!item.equipped,
      })) ?? null;
    const chosen = document.querySelector('[data-pin].chosen')?.getAttribute('data-pin');
    const xs = [...(window.__localFrames || [])].sort((a, b) => a - b);
    return {
      player: inv.currentPlayerId,
      terrainRadius: window.terrainManager?.renderDistance,
      terrainChart: g.terrainChart,
      polarHarvest: !!stores
        .get('player')
        ?.interactions.some((action) => action.alias === 'G' && !action.disabled),
      interactions: (stores.get('player')?.interactions ?? []).slice(0, 20).map((a) => ({
        text: a.text, key: a.key, disabled: !!a.disabled, targetId: a.targetId, alias: a.alias,
        detail: a.detail, resourceItemId: a.resourceItemId, resourceIntent: a.resourceIntent, resourceDelta: a.resourceDelta,
        cooldownReadyAt: a.cooldown?.readyAt, cooldownDurationMs: a.cooldown?.durationMs, pending: a.cooldown?.pending,
      })),
      identity: window.__localIdentitySnapshot(inv.currentPlayerId, g.multiplayer),
      navigation: nav
        ? {
            waypoint: nav.waypoint && { ...nav.waypoint },
            label: nav.waypointLabel,
            pending: nav.pending.waypoint,
            error: nav.errors.waypoint,
          }
        : null,
      ship: ship
        ? {
            anchor: ship.anchor && { ...ship.anchor },
            fuel: ship.fuel,
            mode: ship.mode,
            piloting: ship.piloting,
            landed: ship.landed,
            nearby: ship.nearby,
            busy: ship.busy,
            altitude: ship.altitude,
            cameraMode: ship.cameraMode,
            watching: ship.watching,
            status: ship.status,
            error: ship.error,
            landingTarget: ship.landingTarget && { ...ship.landingTarget },
            position: ship.flight
              ? window.__colonyGeographic(ship.flight.position)
              : ship.anchor && { ...ship.anchor },
            flight: ship.flight
              ? {
                  position: {
                    x: ship.flight.position.x,
                    y: ship.flight.position.y,
                    z: ship.flight.position.z,
                  },
                  velocity: {
                    x: ship.flight.velocity.x,
                    y: ship.flight.velocity.y,
                    z: ship.flight.velocity.z,
                  },
                  throttle: ship.flight.throttle,
                }
              : null,
          }
        : null,
      camera: window.scene?.activeCamera
        ? {
            name: window.scene.activeCamera.name,
            rotation: {
              x: window.scene.activeCamera.rotation.x,
              y: window.scene.activeCamera.rotation.y,
              z: window.scene.activeCamera.rotation.z,
            },
            position: {
              x: window.scene.activeCamera.position.x,
              y: window.scene.activeCamera.position.y,
              z: window.scene.activeCamera.position.z,
            },
          }
        : null,
      position,
      sites,
      owned,
      pack,
      materials: access
        ? {
            personal: access.personal,
            nearbyStorage: access.storage,
            available: access.available,
            sources: access.sources.map((source) => ({
              id: source.id,
              distance: source.distance,
              owned: owned.includes(source.id),
            })),
          }
        : null,
      units: Object.fromEntries(
        owned.filter((id) => p.data.units[id]).map((id) => [id, p.data.units[id]])
      ),
      shared: {
        clock: c.data.clock,
        settlers: c.data.settlers,
        food: c.data.food,
        shortages: c.data.shortageReasons,
      },
      chosen: sites.find((s) => s.id === chosen) ?? null,
      placing: b.isPlacing,
      ui: document.body.innerText.slice(0, 4500),
      frame: {
        count: xs.length,
        medianMs: xs[Math.floor(xs.length * 0.5)] ?? null,
        p95Ms: xs[Math.floor(xs.length * 0.95)] ?? null,
      },
      view: document.querySelector('[data-testid="world-build-view"]') ? 'drone' : 'ground',
    };
  });
  return { ...snapshot, interactions: interactionSnapshot(snapshot.interactions) };
}
async function observe(focus = '') {
  const s = await state();
  const revision = ++serial;
  const controls = await page.evaluate(
    ({ revision, focus }) => {
      window.__localRefs = new Map();
      let i = 0;
      return [...document.querySelectorAll('button,input,select,[role="button"],[role="tab"]')]
        .flatMap((el) => {
          const r = el.getBoundingClientRect(),
            css = getComputedStyle(el);
          const name = (
            el.getAttribute('aria-label') ||
            el.innerText ||
            el.getAttribute('title') ||
            el.getAttribute('placeholder') ||
            el.id ||
            el.tagName
          )
            .trim()
            .replace(/\s+/g, ' ')
            .slice(0, 160);
          if (
            !r.width ||
            !r.height ||
            css.visibility === 'hidden' ||
            css.display === 'none' ||
            r.bottom < 0 ||
            r.top > innerHeight ||
            r.right < 0 ||
            r.left > innerWidth ||
            (focus && !name.toLowerCase().includes(focus.toLowerCase()))
          )
            return [];
          if (i >= 70) return [];
          const ref = revision + ':' + ++i;
          window.__localRefs.set(ref, el);
          return [{ ref, name, disabled: !!el.disabled, kind: el.tagName.toLowerCase() }];
        })
        .slice(0, 70);
    },
    { revision, focus }
  );
  const goal = JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8'));
  const result = {
    code: config.code,
    claim: 'Shared-world campaign, no fixture grants',
    goal,
    zone: config.zone,
    position: s.position,
    distanceToZone: Math.round(mapDistance(s.position, config.zone)),
    identity: {
      ...s.identity,
      agentNamedAt:
        config.agentChosenName && s.identity.name === config.agentChosenName
          ? config.agentNamedAt || null
          : null,
    },
    terrainRadius: s.terrainRadius,
    terrainChart: s.terrainChart,
    polarHarvest: s.polarHarvest,
    interactions: s.interactions,
    navigation: s.navigation,
    quests: await page.evaluate(readQuestSnapshot),
    ship: s.ship,
    camera: s.camera,
    owned: s.owned,
    pack: s.pack,
    materials: s.materials,
    units: s.units,
    shared: s.shared,
    ui: s.ui,
    controls,
    nearby: s.sites
      .map((b) => ({
        ...b,
        metres: Math.round(mapDistance(b, s.position)),
      }))
      .sort((a, b) => a.metres - b.metres)
      .slice(0, 8),
    frame: s.frame,
    view: s.view,
    missingTerrain: [...missing],
    blockedExternal: [...denied],
  };
  log('observation', result);
  await fs.writeFile(
    path.join(data, 'current.json'),
    JSON.stringify({ at: new Date().toISOString(), run, ...result }, null, 2)
  );
  return result;
}
let buildInfo;
try {
  const response = await context.request.get(new URL('/build-info.json', base).href);
  if (!response.ok() || !response.headers()['content-type']?.includes('application/json'))
    throw Error(
      'Game host must serve JSON /build-info.json. Use the canonical compiled game or a declared QA source host.'
    );
  buildInfo = await response.json();
  if (!buildInfo || typeof buildInfo.revision !== 'string' || typeof buildInfo.dirty !== 'boolean')
    throw Error('Game build identity is missing its revision or dirty state.');
} catch (error) {
  log('startup-error', { stage: 'build-info', error: String(error) });
  await page
    .screenshot({ path: path.join(data, 'evidence', run + '-startup-error.png') })
    .catch(() => {});
  await disposeContext().catch(() => {});
  db.close();
  throw error;
}
const starting = await state();
const track = progressTracker(starting);
function recordAction(action, after, details) {
  if (details?.result?.stopReason === 'paused' && !(details.result.gained > 0)) {
    log('paused-action', { action, result: details.result });
    return 0;
  }
  const operator = action.operator === true;
  const unchanged = track(after, operator);
  log('action', { action, ...details, source: operator ? 'operator' : 'agent', unchanged });
  if (unchanged === 3)
    log('incident', {
      category: 'stalled',
      observed: 'Three actions produced no measured progress',
      action,
      hypothesis: null,
    });
  return unchanged;
}
log('start', {
  code: config.code,
  player: starting.player,
  build: buildInfo,
  sourceHash: createHash('sha256').update(source).digest('hex'),
  starting,
  assistance: { grantsToThisActor: false, sharedWorld: true, existingFixtureWorld: true },
  terrain: manifest,
});
async function checkpoint(save = true) {
  if (save && !missing.size) await page.evaluate(() => window.game.savePosition());
  const name = run + '-' + Date.now();
  await page.screenshot({ path: path.join(data, 'evidence', name + '.png') });
  const s = await state();
  await fs.writeFile(path.join(data, 'evidence', name + '.json'), JSON.stringify(s, null, 2));
  log('checkpoint', { name, build: buildInfo, owned: s.owned, position: s.position });
  return name;
}
async function act(input) {
  const a = validateAction(input),
    s = await state();
  let evidence;
  if (['key', 'hold'].includes(a.action)) {
    guardInteraction(a.key, s, config.zone);
    if (s.ship?.piloting && s.ship.mode !== 'autopilot' && a.key === 'KeyT')
      cachedAutopilot(manifest, s);
    await page.locator('#canvas').focus();
    if (a.action === 'key') await page.keyboard.press(a.key);
    else {
      await page.keyboard.down(a.key);
      try {
        await page.waitForTimeout(a.ms);
      } finally {
        await page.keyboard.up(a.key);
      }
    }
  } else if (['click', 'scroll', 'fill'].includes(a.action)) {
    const item = await page.evaluate((ref) => {
      const el = window.__localRefs?.get(ref);
      if (!el?.isConnected) return null;
      const r = el.getBoundingClientRect();
      return {
        chatComposer: !!el.closest('#colony-message,[role="dialog"][aria-label="Colony chat"] form'),
        name: (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || '')
          .trim()
          .replace(/\s+/g, ' '),
        x: r.x + r.width / 2,
        y: r.y + r.height / 2,
        disabled:
          !!el.disabled ||
          !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
      };
    }, a.ref);
    if (!item || Number(a.ref.split(':')[0]) !== serial || item.disabled)
      throw Error('Stale or disabled control; observe again.');
    if (item.chatComposer && input.operator !== true)
      throw Error('Use colony_chat for ordinary messages; generic model chat composition and Send are disabled.');
    if (a.action === 'fill') {
      if (s.chosen && !s.chosen.owned) throw Error('Existing colony fields are read-only.');
      const info = await page.evaluate((ref) => {
        const e = window.__localRefs.get(ref);
        return { type: e.type, tag: e.tagName };
      }, a.ref);
      if (info.tag !== 'INPUT' || !['text', 'search', 'number'].includes(info.type))
        throw Error('This is not an editable player field.');
      if (/^Message$/i.test(item.name) && /^\s*\/goal(?:\s|$)/i.test(a.text))
        throw Error('The model cannot issue operator goal commands. Use ordinary colony_chat.');
      await page.mouse.click(item.x, item.y);
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type(a.text);
    } else if (a.action === 'click') {
      guardPlayerButton(item.name);
      if (s.ship?.piloting && item.name === 'Autopilot off') cachedAutopilot(manifest, s);
      if (
        /\b(place|construct|plan|build|craft|make|queue|dispatch|stage|install|stack)\b/i.test(
          item.name
        )
      )
        buildAllowed(s, config.zone);
      if (
        /dismantle|pause building|stop order|turn off|upgrade|deliver|feed|harvest|plant|collect|refill/i.test(
          item.name
        ) &&
        !s.chosen?.owned
      )
        throw Error(
          'Mutating building controls require selecting one of this player’s own structures.'
        );
      if (s.chosen && !s.chosen.owned && !readonlyInspectorButtons.has(item.name))
        throw Error('Existing colony structures are inspection-only for this player.');
      await page.mouse.click(item.x, item.y);
    } else {
      await page.mouse.move(item.x, item.y);
      await page.mouse.wheel(0, a.dy);
    }
  } else if (a.action === 'ground' || a.action === 'drag' || a.action === 'hold_mouse') {
    const clear = await page.evaluate(
      ({ x, y }) =>
        !!document.elementFromPoint(x, y)?.closest('#canvas,[data-testid="world-ground"]'),
      a
    );
    if (!clear)
      throw Error('This point is covered by a UI control; use its observation reference.');
    if (a.action === 'ground' || a.action === 'hold_mouse') {
      if (!within(s.position, config.zone))
        throw Error('Ground interaction is restricted to the outpost zone.');
      if (s.placing) buildAllowed(s, config.zone);
      if (a.action === 'hold_mouse') {
        if (s.sites.some((b) => !b.owned && mapDistance(b, s.position) < 20))
          throw Error('Move clear of other players’ structures before terrain work.');
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        try {
          await page.waitForTimeout(a.ms);
        } finally {
          await page.mouse.up();
        }
      } else await page.mouse.click(a.x, a.y);
    } else {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down({ button: 'right' });
      try {
        await page.mouse.move(a.x + a.dx, a.y + a.dy, { steps: 10 });
      } finally {
        await page.mouse.up({ button: 'right' });
      }
    }
  } else if (a.action === 'inspect') {
    if (s.placing || s.ship?.piloting || s.ship?.busy)
      throw Error('Finish placement or exit Pioneer before inspecting buildings.');
    if (!s.sites.some((b) => b.id === a.id)) throw Error('Unknown building ID.');
    if (s.view !== 'drone') {
      await page.locator('#canvas').focus();
      await page.keyboard.press('KeyN');
    }
    const ui = page.getByTestId('world-build-view');
    const old = page.getByTestId('building-inspector');
    if (await old.isVisible())
      await old.getByRole('button', { name: 'Close building inspector', exact: true }).click();
    await ui.getByRole('button', { name: 'Manage', exact: true }).click();
    const pin = ui.locator('[data-pin=' + JSON.stringify(a.id) + ']');
    await pin.focus({ timeout: 3000 });
    await pin.click({ timeout: 3000 });
  } else if (a.action === 'wait') await page.waitForTimeout(a.seconds * 1000);
  else if (a.action === 'checkpoint') evidence = await checkpoint();
  else if (a.action === 'reload') {
    await checkpoint();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready();
  }
  const after = await state();
  const unchanged = recordAction(a, after, {
    before: { position: s.position, owned: s.owned },
    after: { position: after.position, owned: after.owned },
    checkpoint: evidence,
  });
  return {
    ok: true,
    unchanged,
    position: after.position,
    owned: after.owned,
    checkpoint: evidence,
  };
}
async function walkTo(target) {
  if (
    ![target.x, target.z, target.seconds ?? 15].every(Number.isFinite) ||
    (target.seconds ?? 15) <= 0 ||
    (target.seconds ?? 15) > 20
  )
    throw Error('walk_to requires finite global x/z and a 1–20 second budget.');
  const initial = await state();
  if (initial.ship?.piloting || initial.ship?.busy)
    throw Error('Land and exit the ship before walking.');
  if (initial.view !== 'ground') throw Error('Return to ground with Done before walking.');
  if (missing.size) throw Error('Offline terrain coverage is incomplete.');
  cachedWalk(manifest, initial, target);
  const deadline = Date.now() + (target.seconds ?? 15) * 1000;
  const distance = (s) => mapDistance(target, s.position);
  async function step(key, ms) {
    if (JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8')).paused)
      throw Error('Campaign paused.');
    await page.locator('#canvas').focus();
    await page.keyboard.down(key);
    try {
      await page.waitForTimeout(ms);
    } finally {
      await page.keyboard.up(key);
    }
    return state();
  }
  let current = initial,
    steps = 0,
    stalls = 0,
    reason = 'time-budget';
  if (distance(current) > 2) {
    const r = await step('KeyD', 300),
      f = await step('KeyW', 300);
    const right = {
      x: mapDelta(initial.position.x, r.position.x),
      z: r.position.z - initial.position.z,
    };
    const forward = { x: mapDelta(r.position.x, f.position.x), z: f.position.z - r.position.z };
    current = f;
    while (Date.now() < deadline && distance(current) > 2) {
      if (missing.size) {
        reason = 'offline-coverage';
        break;
      }
      const prior = distance(current);
      current = await step(
        walkKey(target, current.position, right, forward),
        Math.min(700, Math.max(100, (prior - 1) * 150))
      );
      steps++;
      stalls = distance(current) >= prior - 0.1 ? stalls + 1 : 0;
      if (stalls >= 3) {
        reason = 'no-progress';
        log('incident', {
          category: 'stalled',
          observed: 'Three physical movement steps did not approach the target',
          target,
          position: current.position,
          hypothesis: null,
        });
        break;
      }
    }
  }
  const result = {
    position: current.position,
    reached: distance(current) <= 2,
    distanceRemaining: Math.round(distance(current) * 10) / 10,
    steps,
    stopReason: distance(current) <= 2 ? 'arrived' : reason,
    status:
      distance(current) <= 2
        ? 'arrived'
        : distance(current) < distance(initial) - 0.2
          ? 'progress'
          : 'blocked',
    metresCloser: Math.round((distance(initial) - distance(current)) * 10) / 10,
  };
  recordAction({ ...target, action: 'walk_to' }, current, { before: initial.position, result });
  return result;
}
let busy = false, closing = false;
const controls = createControls({ page, state, config, data, manifest, log });
async function socialIdentity() {
  return page.evaluate(() => {
    const g = window.__GAME_DEBUG__?.getState();
    return { room: g?.multiplayer?.code, connection: g?.multiplayer?.connection,
      self: window.__colonyStores?.().get('inventory')?.currentPlayerId };
  });
}
const goals = createGoalSession({
  room: config.code,
  readSnapshot: async () => {
    const before = await socialIdentity(), social = await readSocialSnapshot(page), after = await socialIdentity();
    if (before.room !== after.room || before.self !== after.self || before.connection !== after.connection)
      throw Error('Shared identity changed during social observation.');
    return { ...after, ready: social.ready === true, social };
  },
  createControl: self => createGoalControl({ data: path.resolve(data), room: config.code, self }),
  consumeResume: intent => consumeCampaignResumeIntent(intent, { data, caller: 'operator' }),
  readAck: id => {
    const row = db.prepare("SELECT value FROM events WHERE kind='goal-ack' AND json_extract(value,'$.requestId')=? ORDER BY id DESC LIMIT 1").get(id);
    return row ? JSON.parse(row.value) : null;
  },
  writeAck: (requestId, receipt) => log('goal-ack', { requestId, ...receipt }),
  sendChat: message => sendSocialChat(page, message),
});
let pollingGoals = false, socialError;
const goalPoll = setInterval(async () => {
  if (pollingGoals || closing) return;
  pollingGoals = true;
  try {
    // Read/apply controls even during a bounded macro so pause becomes visible
    // to its private goal checks. UI acknowledgments wait for the input lease.
    await goals.poll();
    if (!busy && !closing) {
      busy = true;
      try { const ack = await goals.drain(); if (ack) serial++; }
      finally { busy = false; }
    }
    socialError = null;
  } catch (error) {
    const message = String(error);
    if (message !== socialError) log('social-control-unavailable', { error: message });
    socialError = message;
  } finally { pollingGoals = false; }
}, 2000);

const server = createServer(async (req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.method !== 'POST' || req.url !== '/command') {
    res.writeHead(404);
    return res.end('{}');
  }
  if (busy) {
    res.writeHead(409);
    return res.end(JSON.stringify({ error: 'A player action is already running.' }));
  }
  busy = true;
  try {
    let text = '';
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 12000) throw Error('Command too large.');
    }
    const body = JSON.parse(text);
    if (body.command !== 'observe') log('request', body);
    let result;
    if (body.command === 'observe') result = await observe(String(body.focus || '').slice(0, 80));
    else if (body.command === 'operator_status' || body.command === 'operator_bind') {
      if (body.operator !== true) throw Error('Operator binding requires the private operator CLI.');
      result = body.command === 'operator_bind' ? await goals.bind(body.operators) : await goals.status();
    } else if (body.command === 'social') result = compactSocialSnapshot(await readSocialSnapshot(page));
    else if (body.command === 'chat' || body.command === 'emote') {
      const goal = JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8'));
      if (goal.paused && body.operator !== true) throw Error('Campaign paused by its operator.');
      try {
        result = body.command === 'chat' ? await sendSocialChat(page, body) : await sendSocialEmote(page, body);
        log('social-action', { command: body.command, source: body.operator ? 'operator' : 'agent', result });
      } finally { serial++; }
    } else if (body.command === 'quests') {
      result = {
        goal: JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8')),
        quests: await page.evaluate(readQuestSnapshot),
      };
      log('quest-observation', result);
    } else if (
      ['act', 'walk_to', 'waypoint', 'fly_to', 'ship', 'view', 'name', 'quest', 'look', 'gather'].includes(
        body.command
      )
    ) {
      const goal = JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8'));
      if (goal.paused && !allowedWhilePaused(body)) throw Error('Campaign paused by its operator.');
      if (missing.size && !(body.command === 'act' && body.action === 'checkpoint'))
        throw Error(
          'Offline terrain coverage is incomplete. Extend the pack and restart the controller.'
        );
      // Even failed controls can change the dialog or move the player.
      try {
        if (body.command === 'act') result = await act(body);
        else if (body.command === 'walk_to') result = await walkTo(body);
        else {
          result = await controls(body);
          recordAction(body, await state(), { result });
        }
      } finally {
        serial++;
      }
    } else if (body.command === 'screenshot') {
      const image = run + '-' + Date.now() + '.png';
      await page.screenshot({ path: path.join(data, 'evidence', image) });
      log('screenshot', { image });
      result = { image };
    } else if (body.command === 'report') {
      const issue = {
        category: String(body.category || 'unknown').slice(0, 60),
        observed: String(body.observed || '').slice(0, 2000),
        hypothesis: body.hypothesis ? String(body.hypothesis).slice(0, 1000) : null,
        checkpoint: await checkpoint(false),
      };
      log('incident', issue);
      result = { recorded: true, ...issue };
    } else throw Error('Unknown tool command.');
    res.end(JSON.stringify(result));
  } catch (error) {
    log('tool-error', { error: String(error) });
    res.writeHead(400);
    res.end(JSON.stringify({ error: String(error) }));
  } finally {
    busy = false;
  }
});
const socket = path.join(data, 'control.sock');
// A live controller must never be displaced. systemd owns the one browser/profile.
try {
  await fs.access(socket);
  throw Error('Controller socket exists; check its owner before restarting.');
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}
server.listen(socket, async () => {
  await fs.chmod(socket, 0o600);
  await observe();
  console.log(JSON.stringify({ ready: true, code: config.code, run, build: buildInfo }));
});
async function close() {
  if (closing) return;
  closing = true;
  clearInterval(goalPoll);
  server.close();
  await checkpoint().catch(() => {});
  await page.goto('about:blank').catch(() => {});
  await disposeContext();
  await fs.unlink(socket).catch(() => {});
  db.close();
  process.exit();
}
shutdown = close;
