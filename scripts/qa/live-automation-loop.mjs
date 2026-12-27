#!/usr/bin/env node
/** Actual-host paid-save continuation. Evaluations read game/DOM state; game mutations use UI input. */
import { chromium, devices } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const i = a.indexOf('=');
    return [a.slice(2, i), a.slice(i + 1)];
  })
);
for (const key of ['url', 'expected-sha', 'save', 'report', 'label'])
  if (!args[key]) throw Error('Required --' + key);
const mode = args.device || 'desktop';
const resumeMined = args['resume-mined'] === 'true';
const verifyOnly = args['verify-only'] === 'true';
assert(['desktop', 'touch'].includes(mode));
const url = new URL(args.url),
  out = path.resolve('playtest-results/progression', args.label);
if (await fs.stat(out).catch(() => null))
  throw Error('Evidence label exists; preserve it and choose another.');
await fs.mkdir(out, { recursive: true });
await fs.mkdir(path.join(out, 'saves'));
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const canonical = (value) =>
  JSON.stringify(
    (function sort(v) {
      if (Array.isArray(v)) return v.map(sort);
      if (v && typeof v === 'object')
        return Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sort(v[k])])
        );
      return v;
    })(value)
  );
// Decode Playwright's encoded building records only; never rewrite saved records.
function decodedValue(value, refs = new Map()) {
  if (!value || typeof value !== 'object') return value;
  if ('ref' in value) {
    assert(refs.has(value.ref), 'Missing saved reference');
    return refs.get(value.ref);
  }
  if (value.v === 'undefined') return undefined;
  if (value.v === 'null') return null;
  if (value.o) {
    const result = {};
    if (value.id !== undefined) refs.set(value.id, result);
    for (const entry of value.o) result[entry.k] = decodedValue(entry.v, refs);
    return result;
  }
  if (value.a) {
    const result = [];
    if (value.id !== undefined) refs.set(value.id, result);
    for (const entry of value.a) result.push(decodedValue(entry, refs));
    return result;
  }
  throw Error('Unsupported saved building value');
}
async function identity() {
  const html = await (await fetch(url)).text();
  const tag = (html.match(/<script\b[^>]*>/g) || []).find((t) => /type=["']module["']/.test(t));
  const entry = tag?.match(/\bsrc=["']([^"']+)/)?.[1];
  assert(entry, 'Missing deployed module');
  const bytes = Buffer.from(await (await fetch(new URL(entry, url))).arrayBuffer());
  const sha = digest(bytes);
  assert.equal(sha, args['expected-sha'], 'Live entry changed or differs from qualified release');
  return { url: url.href, entry, sha };
}
const deployed = await identity();
const inputBytes = await fs.readFile(args.save),
  storage = JSON.parse(inputBytes),
  previous = JSON.parse(await fs.readFile(args.report, 'utf8'));
// Restore a retained save in a NEW QA context at the deployed origin; all saved values/DB records remain exact.
for (const origin of storage.origins) origin.origin = url.origin;
const ids = previous.freshAutomation?.ids || previous.ids,
  vein = previous.freshAutomation?.veinId || previous.vein;
assert.equal(storage.origins.length, 1, 'Expected one retained application origin');
assert(
  ids?.miner && ids.rover && ids.storage && ids.processor && vein,
  'Missing retained pipeline identities'
);
const report = {
  version: 1,
  label: args.label,
  mode,
  url: url.href,
  deployed,
  inputSave: args.save,
  inputSaveSha: digest(inputBytes),
  inputReport: args.report,
  inputReportSha: digest(await fs.readFile(args.report)),
  resumeMined,
  kind: verifyOnly ? 'same-artifact-public-replay' : 'paid-automation-loop',
  qualifiedSource: args['source-root'] || null,
  ids,
  vein,
  actions: [],
  checks: [],
  errors: [],
  captures: [],
  measurements: [],
  authority: {
    grants: 0,
    costBypasses: 0,
    terrainMocks: 0,
    domainWrites: 0,
    input: mode === 'touch' ? 'touchscreen taps and form input' : 'pointer/keyboard and form input',
  },
  started: new Date().toISOString(),
  completed: false,
};
await fs.copyFile(new URL(import.meta.url), path.join(out, 'executed-runner.mjs'));
report.executedRunnerSha = digest(await fs.readFile(new URL(import.meta.url)));
const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium-browser',
  headless: true,
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=gl-egl',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ],
});
const viewport = mode === 'touch' ? { width: 390, height: 844 } : { width: 1280, height: 800 };
const context = await browser.newContext({
  ...(mode === 'touch' ? devices['Pixel 7'] : {}),
  viewport,
  storageState: storage,
  recordVideo: { dir: path.join(out, 'video'), size: viewport },
});
const page = await context.newPage();
page.setDefaultTimeout(20000);
page.on('pageerror', (e) => report.errors.push(e.message));
const start = Date.now();
let baseline, postMine, finalState;
function log(action, details = {}) {
  const row = { seconds: +((Date.now() - start) / 1000).toFixed(2), action, ...details };
  report.actions.push(row);
  console.log(JSON.stringify(row));
}
function check(name, pass, observed) {
  report.checks.push({ name, result: pass ? 'pass' : 'fail', observed });
  assert(pass, name + ': ' + JSON.stringify(observed));
}
async function read() {
  return page.evaluate(
    ({ ids }) => {
      const stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s,
        p = stores.get('production'),
        b = stores.get('building'),
        c = stores.get('colony'),
        inv = stores.get('inventory'),
        m = stores.get('machine');
      const debug = window.__GAME_DEBUG__.getState(),
        scene = window.scene,
        rover = scene.getTransformNodeByName('placed_' + ids.rover + '_root'),
        display = scene.getTransformNodeByName('placed_' + ids.storage + '_root_storage_display');
      const counts = {};
      for (const item of inv.items) counts[item.id] = (counts[item.id] || 0) + item.quantity;
      return JSON.parse(
        JSON.stringify({
          production: p.data,
          busy: p.busy,
          sites: b.placedBuildings,
          disabled: c.data.disabled,
          colony: c.data,
          objectives: localStorage.getItem('terraform-objectives-v1'),
          names: c.data.names,
          inventory: counts,
          active: m.activeBuildingId,
          enabled: Object.fromEntries(Object.values(ids).map((id) => [id, m.isMachineEnabled(id)])),
          identity: inv.currentPlayerId,
          inventoryDetails: inv.items
            .map((i) => ({
              id: i.id,
              quantity: i.quantity,
              stackId: i.stackId,
              position: i.position,
            }))
            .sort((a, b) => a.stackId.localeCompare(b.stackId)),
          origin: debug.terrainOrigin,
          chart: debug.terrainChart,
          foot: debug.playerPosition,
          grid: m.powerGridStats,
          display: display?.metadata,
          physicalRover: rover
            ? {
                x: rover.getAbsolutePosition().x,
                y: rover.getAbsolutePosition().y,
                z: rover.getAbsolutePosition().z,
              }
            : null,
        })
      );
    },
    { ids }
  );
}
async function wait(name, predicate, timeout = 240000) {
  const time = Date.now();
  let last,
    announced = time;
  while (Date.now() - time < timeout) {
    last = await read();
    if (predicate(last)) return last;
    if (Date.now() - announced > 20000) {
      log(name + ' waiting', {
        miner: last.production.units[ids.miner]?.stock,
        rover: last.production.units[ids.rover]?.status,
        cargo: last.production.units[ids.rover]?.cargo,
        energyWh: last.production.units[ids.rover]?.energyWh,
        processor: last.production.units[ids.processor]?.stock,
      });
      announced = Date.now();
    }
    await page.waitForTimeout(300);
  }
  throw Error(name + ' timed out: ' + JSON.stringify(last?.production.units));
}
async function capture(name) {
  const timing = { readStart: (Date.now() - start) / 1000 };
  const before = await read();
  timing.readEnd = (Date.now() - start) / 1000;
  timing.screenshotStart = (Date.now() - start) / 1000;
  await page.screenshot({ path: path.join(out, name + '.png') });
  timing.screenshotEnd = (Date.now() - start) / 1000;
  await fs.writeFile(path.join(out, name + '.state.json'), JSON.stringify(before, null, 2));
  timing.saveStart = (Date.now() - start) / 1000;
  await context.storageState({ path: path.join(out, 'saves', name + '.json'), indexedDB: true });
  timing.saveEnd = (Date.now() - start) / 1000;
  const after = await read();
  timing.afterReadEnd = (Date.now() - start) / 1000;
  await fs.writeFile(path.join(out, name + '.state-after.json'), JSON.stringify(after, null, 2));
  report.captures.push({
    name,
    timing,
    note: 'State, image and durable save are sequential observations, not an atomic frame.',
  });
  await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  return after;
}
async function focusPanel(scope) {
  await scope.evaluate((el) => el.scrollIntoView({ block: 'start' }));
}
async function fill(control, value) {
  await press(control);
  await control.fill(String(value));
  log('input', {
    method: 'form fill',
    device: mode,
    label: await control.getAttribute('aria-label'),
    value: String(value),
  });
}

async function press(control) {
  await control.waitFor({ state: 'visible' });
  await control.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  const r = await control.boundingBox();
  assert(r, 'Control has no bounds');
  const hit = await control.evaluate((el) => {
    const r = el.getBoundingClientRect(),
      h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return h === el || (!!h && el.contains(h));
  });
  assert(hit, 'Control occluded: ' + (await control.textContent()));
  assert(r.height >= 43.9 && r.width >= 43.9, 'Undersized control: ' + JSON.stringify(r));
  assert(
    r.x >= -1 &&
      r.y >= -1 &&
      r.x + r.width <= viewport.width + 1 &&
      r.y + r.height <= viewport.height + 1,
    'Clipped control: ' + JSON.stringify(r)
  );
  log('input', {
    method: mode === 'touch' ? 'tap' : 'click',
    label: (await control.getAttribute('aria-label')) || (await control.textContent())?.trim(),
    bounds: r,
    hit,
  });
  if (mode === 'touch') await control.tap();
  else await control.click();
}
async function pick(control, value) {
  await press(control);
  const listId = await control.getAttribute('aria-controls');
  assert(listId, 'Expected deployed illustrated picker');
  const row = page
    .locator('#' + listId)
    .locator('[role="option"][data-value=' + JSON.stringify(String(value)) + ']');
  assert.notEqual(await row.getAttribute('aria-disabled'), 'true', 'Locked picker option');
  await press(row);
  assert.equal(await control.getAttribute('data-value'), String(value));
  log('picker selected', { label: await control.getAttribute('aria-label'), value: String(value) });
}
const world = () => page.getByTestId('world-build-view'),
  action = (name) => world().getByRole('button', { name, exact: true });
async function openWorld() {
  if (await world().isVisible()) return;
  if (await page.getByTestId('machine-menu-overlay').isVisible()) {
    await press(page.getByTestId('world-from-machine'));
  } else if (mode === 'touch') {
    await press(page.getByRole('button', { name: 'Build', exact: true }));
    await press(page.getByTestId('world-build'));
  } else {
    await page.locator('#canvas').focus();
    await page.keyboard.press('KeyN');
  }
  await world().waitFor({ state: 'visible' });
}
async function expand() {
  const b = world().getByRole('button', { name: 'Expand command dock', exact: true });
  if (await b.isVisible()) await press(b);
}
async function inspect(id, { console: full = true } = {}) {
  await openWorld();
  const collapse = world().getByRole('button', { name: 'Collapse command dock', exact: true });
  if (await collapse.isVisible()) await press(collapse);
  const pin = world().locator('[data-pin=' + JSON.stringify(id) + ']');
  let found = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (await pin.count()) {
      const clear = await pin.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return h === el || (!!h && el.contains(h));
      });
      if (clear) {
        await press(pin);
        found = true;
        break;
      }
    }
    await press(action('Zoom out'));
  }
  if (!found) {
    await press(page.getByTestId('world-flow'));
    await pick(page.getByRole('combobox', { name: 'Find machine or route', exact: true }), id);
    await press(page.getByRole('button', { name: 'Manage station', exact: true }));
  }
  await expand();
  await page.getByTestId('station-inspector').waitFor({ state: 'visible' });
  assert(
    (
      await world()
        .locator('[data-pin=' + JSON.stringify(id) + ']')
        .getAttribute('class')
    )
      .split(/\s+/)
      .includes('chosen'),
    'Requested station pin was not selected'
  );
  const selectedName = (await read()).names[id];
  if (selectedName)
    assert.equal(
      (await page.getByTestId('station-inspector').locator('h2').innerText()).trim(),
      selectedName,
      'Inspector selected another station'
    );
  if (full) {
    await press(world().getByRole('button', { name: /^Full console/ }));
    await page.getByTestId('machine-menu-overlay').waitFor({ state: 'visible' });
    assert.equal((await read()).active, id, 'Console selected another machine');
  }
}
async function closeConsole() {
  if (await page.getByTestId('machine-menu-overlay').isVisible())
    await press(page.getByTestId('machine-close-button'));
}
async function warehouseCloseup(name) {
  await press(page.getByTestId('world-flow'));
  await pick(
    page.getByRole('combobox', { name: 'Find machine or route', exact: true }),
    ids.storage
  );
  await press(page.getByRole('button', { name: 'Manage station', exact: true }));
  const collapse = world().getByRole('button', { name: 'Collapse command dock', exact: true });
  if (await collapse.isVisible()) await press(collapse);
  for (let n = 0; n < 6; n++) await press(action('Zoom in'));
  await page.waitForTimeout(300);
  return capture(name);
}
async function doneWorld() {
  const collapse = world().getByRole('button', { name: 'Collapse command dock', exact: true });
  if (await collapse.isVisible()) await press(collapse);
  await press(action('Done'));
  await world().waitFor({ state: 'hidden', timeout: 20000 });
}
async function setEnabled(id, value) {
  if ((await read()).enabled[id] === value) return;
  if (!(await page.getByTestId('machine-menu-overlay').isVisible()) || (await read()).active !== id)
    await inspect(id);
  await press(page.locator('#machine-manage'));
  await press(page.getByTestId('status-power-toggle'));
  await press(page.locator('#machine-automation'));
  await wait('enable-state', (s) => s.enabled[id] === value, 15000);
  log('machine enabled', { id, value });
}
async function route(source, destination, item) {
  await setEnabled(ids.rover, false);
  await inspect(ids.rover);
  const panel = page.getByTestId('production-panel');
  assert(!(await read()).production.units[ids.rover]?.cargo, 'Route edit would abandon cargo');
  await pick(panel.getByRole('combobox', { name: 'Pickup buffer', exact: true }), source);
  await pick(panel.getByRole('combobox', { name: 'Drop-off buffer', exact: true }), destination);
  await pick(panel.getByRole('combobox', { name: 'Cargo resource', exact: true }), item);
  await press(panel.getByRole('button', { name: 'Save transport route', exact: true }));
  await wait(
    'route saved',
    (s) => {
      const u = s.production.units[ids.rover];
      return (
        !s.busy && u.sourceId === source && u.destinationId === destination && u.itemId === item
      );
    },
    15000
  );
  log('route saved', { source, destination, item });
}
async function audit(scope, label) {
  const measures = [];
  const overflow = await scope.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert(overflow <= 1, label + ' nested horizontal overflow ' + overflow);
  for (const control of await scope.locator('button,input:not([type="checkbox"]),summary').all()) {
    if (!(await control.isVisible())) continue;
    await control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const r = await control.boundingBox();
    if (!r || r.height === 0) continue;
    const data = await control.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        label: el.getAttribute('aria-label') || el.textContent?.trim(),
        disabled: el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true',
        width: r.width,
        height: r.height,
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        hit: h === el || (!!h && el.contains(h)),
      };
    });
    assert(
      data.width >= 43.9 && data.height >= 43.9,
      label + ' small target ' + JSON.stringify(data)
    );
    assert(
      data.left >= -1 && data.right <= viewport.width + 1,
      label + ' horizontal clipping ' + JSON.stringify(data)
    );
    assert(
      data.top >= -1 && data.bottom <= viewport.height + 1,
      label + ' vertical clipping ' + JSON.stringify(data)
    );
    if (!data.disabled) assert(data.hit, label + ' hidden action ' + JSON.stringify(data));
    measures.push(data);
  }
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'Page horizontal overflow'
  );
  const images = [];
  for (const img of await scope
    .locator('img.resource-item-icon,[data-testid=production-flow] img')
    .all()) {
    if (!(await img.isVisible())) continue;
    await img.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await img.waitFor({ state: 'visible' });
    await page.waitForFunction(
      (el) => el.complete && el.naturalWidth > 0,
      await img.elementHandle(),
      { timeout: 15000 }
    );
    const data = await img.evaluate((el) => ({
      src: el.getAttribute('src'),
      item: el.getAttribute('data-item-id'),
      width: el.naturalWidth,
    }));
    assert(!data.src?.endsWith('/unknown.jpg'), label + ' missing resource artwork');
    images.push(data);
  }
  report.measurements.push({
    label,
    viewport,
    nestedOverflow: overflow,
    images,
    controls: measures,
  });
  log('layout audit', { label, controls: measures.length });
}
function stock(s, id, item) {
  return s.production.units[id]?.stock[item] || 0;
}
function cutMap(s) {
  return Object.fromEntries(
    Object.values(s.production.excavation?.patches || {}).flatMap((p) =>
      p.cuts.map((c) => [c.id, c])
    )
  );
}
function retainCuts(before, after) {
  const a = cutMap(before),
    b = cutMap(after);
  for (const [id, cut] of Object.entries(a))
    assert.equal(canonical(b[id]), canonical(cut), 'Existing cut changed: ' + id);
  return { before: Object.keys(a).length, after: Object.keys(b).length };
}
function pausedLedger(s) {
  return {
    ore: s.production.ore,
    completed: s.production.completed,
    hauled: s.production.hauled,
    excavation: s.production.excavation,
    groundSpent: s.production.groundSpent,
    groundCapacity: s.production.groundCapacity,
    waterCredits: s.production.waterCredits || {},
    finiteWater: Object.fromEntries(
      [
        'spent',
        'stored',
        'waterFrame',
        'waterFrameBroken',
        'waterProduced',
        'waterReceipts',
        'waterOutbox',
        'inlets',
      ].map((k) => [k, s.colony[k]])
    ),
    robotAppearance: Object.fromEntries(
      [
        'helmet',
        'visor',
        'optics',
        'torso',
        'shoulders',
        'sleeve',
        'gauntlet',
        'spine',
        'dorsal',
        'basin',
        'quad',
        'greave',
        'shoe',
        'dust',
        'wear',
      ].map((key) => [key, s.colony[key]])
    ),
    crew: {
      residents: s.colony.residents,
      settlers: s.colony.settlers,
      shortage: s.colony.shortage,
    },
    identity: s.identity,
    inventory: s.inventory,
    inventoryDetails: s.inventoryDetails,
    sites: s.sites
      .filter((s) => s.blueprintId !== 'hauler_01')
      .map((s) => ({ id: s.id, blueprintId: s.blueprintId, globalPosition: s.globalPosition }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    units: Object.fromEntries(
      Object.values(ids).map((id) => {
        const u = s.production.units[id];
        return [
          id,
          Object.fromEntries(
            [
              'stock',
              'recipeId',
              'batches',
              'progress',
              'oreDepositId',
              'oreCursor',
              'oreCursorFrame',
              'oreCursors',
              'sourceId',
              'destinationId',
              'itemId',
              'cargo',
            ]
              .filter((k) => u[k] !== undefined)
              .map((k) => [k, u[k]])
          ),
        ];
      })
    ),
    disabled: s.disabled,
  };
}
async function startGame() {
  await page.goto(new URL('/?quality=balanced', url).href);
  await press(page.locator('.play .button').first());
  await page.waitForFunction(
    () => {
      const d = window.__GAME_DEBUG__?.getState(),
        p = document
          .querySelector('#app')
          ?.__vue_app__?.config.globalProperties.$pinia._s.get('production'),
        t = window.terrainManager;
      return (
        d?.isPlayerSpawned &&
        !d.isWorldLoading &&
        p?.ready &&
        t?.hasInitialized &&
        !t.isTeleporting &&
        t.debugStatus().loadingChunks === 0 &&
        t.debugStatus().fullyLoadedChunks >= 9 &&
        window.scene.isReady()
      );
    },
    null,
    { timeout: 150000 }
  );
}
try {
  await startGame();
  report.environment = {
    node: process.version,
    browser: browser.version(),
    viewport,
    emulation:
      mode === 'touch'
        ? 'Playwright Pixel 7 (Chromium), not a physical device'
        : 'desktop Chromium',
    page: await page.evaluate(() => ({
      userAgent: navigator.userAgent,
      devicePixelRatio,
      maxTouchPoints: navigator.maxTouchPoints,
      coarsePointer: matchMedia('(pointer: coarse)').matches,
    })),
  };
  baseline = await read();
  assert.equal(
    baseline.identity,
    storage.origins[0].localStorage.find((x) => x.name === 'terraform_together_player_id')?.value,
    'Player identity changed'
  );
  const records = storage.origins[0].indexedDB
    .find((db) => db.name === 'game-inventory')
    .stores.find((store) => store.name === 'player-inventories').records;
  const savedProduction = records.find((r) => r.key === 'terraform-production-v1').value;
  const savedColony = JSON.parse(
    storage.origins[0].localStorage.find((r) => r.name === 'terraform-colony-v1').value
  );
  const savedInventory = records
    .find((r) => r.key === baseline.identity)
    .value.map((i) => ({
      id: i.id,
      quantity: i.quantity,
      stackId: i.stackId,
      position: i.position,
    }))
    .sort((a, b) => a.stackId.localeCompare(b.stackId));
  assert.equal(
    canonical(baseline.inventoryDetails),
    canonical(savedInventory),
    'Input inventory changed on load'
  );
  for (const key of ['groundSpent', 'groundCapacity', 'excavation'])
    assert.equal(
      canonical(baseline.production[key]),
      canonical(savedProduction[key]),
      'Input ' + key + ' changed on load'
    );
  for (const [id, deposit] of Object.entries(savedProduction.ore.deposits))
    for (const key of Object.keys(deposit))
      assert.equal(
        canonical(baseline.production.ore.deposits[id]?.[key]),
        canonical(deposit[key]),
        'Input ore record changed ' + id + '/' + key
      );
  for (const key of [
    'spent',
    'stored',
    'waterFrame',
    'waterFrameBroken',
    'waterProduced',
    'waterReceipts',
    'waterOutbox',
    'inlets',
    'residents',
    'settlers',
    'shortage',
  ])
    assert.equal(
      canonical(baseline.colony[key]),
      canonical(savedColony[key]),
      'Input colony field changed ' + key
    );
  const custodyFields = [
    'stock',
    'batches',
    'progress',
    'recipeId',
    'oreDepositId',
    'oreCursor',
    'oreCursorFrame',
    'oreCursors',
    'sourceId',
    'destinationId',
    'itemId',
    'cargo',
    'produced',
  ];
  for (const id of Object.values(ids)) {
    assert(
      savedProduction.units[id] && baseline.production.units[id],
      'Saved worker missing ' + id
    );
    for (const key of custodyFields)
      assert.equal(
        canonical(baseline.production.units[id][key]),
        canonical(savedProduction.units[id][key]),
        'Input worker custody changed ' + id + '/' + key
      );
  }
  for (const key of ['completed', 'hauled'])
    assert.equal(
      canonical(baseline.production[key]),
      canonical(savedProduction[key]),
      'Input production counter changed ' + key
    );
  const savedSites = storage.origins[0].indexedDB
    .find((db) => db.name === 'game-buildings')
    .stores.find((store) => store.name === 'placed-structures')
    .records.map((r) => (r.valueEncoded ? decodedValue(r.valueEncoded) : r.value));
  assert.equal(
    canonical(baseline.sites.map((s) => s.id).sort()),
    canonical(savedSites.map((s) => s.id).sort()),
    'Saved structure identities changed'
  );
  for (const saved of savedSites) {
    const loaded = baseline.sites.find((site) => site.id === saved.id);
    for (const key of [
      'blueprintId',
      'globalPosition',
      'rotation',
      'paidMaterials',
      'foundationId',
    ])
      assert.equal(
        canonical(loaded[key]),
        canonical(saved[key]),
        'Saved structure anchor/payment changed ' + saved.id + '/' + key
      );
  }
  assert(baseline.production.ore.deposits[vein], 'Retained reserve missing');
  assert(
    !baseline.production.units[ids.rover].cargo,
    'Retained cargo needs original-route recovery before a new run'
  );
  check('existing-save-loaded', true, {
    identity: baseline.identity,
    structures: baseline.sites.length,
    vein,
    spent: baseline.production.ore.deposits[vein].spent,
    capacity: baseline.production.ore.deposits[vein].capacity,
  });
  await capture('01-existing-save');
  if (!verifyOnly) {
    const remaining =
      baseline.production.ore.deposits[vein].capacity -
      baseline.production.ore.deposits[vein].spent;
    assert(
      resumeMined || remaining >= (mode === 'desktop' ? 12 : 6),
      'Insufficient retained reserve for this sequential test'
    );
    assert.equal(
      baseline.production.units[ids.processor].batches,
      0,
      'Existing paid processor order must complete before this test'
    );
    await setEnabled(ids.processor, false);
    await closeConsole();
    const total = (id) =>
      Object.values(baseline.production.units[id].stock).reduce((n, q) => n + q, 0);
    assert(
      (resumeMined || 24 - total(ids.miner) >= 6) &&
        24 - total(ids.processor) >= 6 &&
        240 - total(ids.storage) >= 6,
      'Insufficient existing buffer headroom'
    );
    await setEnabled(ids.miner, false);
    await setEnabled(ids.rover, false);
    await inspect(ids.miner);
    let extracted;
    if (resumeMined) {
      assert.equal(
        digest(inputBytes),
        previous.outputSaveSha,
        'Continuation must use exact failed output save'
      );
      const proof = previous.checks.find(
        (c) => c.name === 'finite-real-extraction' && c.result === 'pass'
      );
      assert(
        proof && previous.completed === false,
        'No completed finite-mining checkpoint to resume'
      );
      assert.equal(
        proof.observed.spentDelta,
        proof.observed.extracted,
        'Prior extraction was not finite'
      );
      for (const key of ['grants', 'costBypasses', 'terrainMocks', 'domainWrites'])
        assert.equal(previous.authority[key], 0, 'Prior run used ' + key);
      const prior = JSON.parse(
        await fs.readFile(
          path.join(path.dirname(args.report), '04-c-mined.state-after.json'),
          'utf8'
        )
      );
      postMine = await read();
      assert.equal(
        canonical(postMine.production.ore),
        canonical(prior.production.ore),
        'Retained mining ledger differs'
      );
      assert.equal(
        canonical(postMine.production.excavation),
        canonical(prior.production.excavation),
        'Retained cuts differ'
      );
      extracted = proof.observed.extracted;
      assert(
        extracted >= 6 &&
          stock(postMine, ids.miner, 'iron_ore') === stock(prior, ids.miner, 'iron_ore'),
        'Retained paid raw missing'
      );
      assert.equal(
        await page.getByTestId('excavator-resource-target').getAttribute('data-value'),
        vein
      );
      await audit(page.getByTestId('excavator-work-panel'), 'C retained target and order');
      await focusPanel(page.getByTestId('excavator-work-panel'));
      await capture('02-c-retained-target');
      check('retained-paid-extraction', true, {
        predecessor: args.report,
        predecessorEntry: previous.deployed,
        extracted,
        spent: postMine.production.ore.deposits[vein].spent,
        raw: stock(postMine, ids.miner, 'iron_ore'),
        note: 'Earlier actual touch extraction is retained; no additional mining or reserve reset.',
      });
    } else {
      await pick(page.getByTestId('excavator-resource-target'), vein);
      await press(page.getByTestId('save-excavator-resource-target'));
      await wait(
        'target saved',
        (s) => !s.busy && s.production.units[ids.miner].oreDepositId === vein,
        15000
      );
      await audit(page.getByTestId('excavator-work-panel'), 'C target and order');
      await focusPanel(page.getByTestId('excavator-work-panel'));
      await capture('02-c-target');
      const beforeMine = await read();
      await setEnabled(ids.miner, true);
      await capture('03-c-active');
      await wait(
        'finite extraction',
        (s) => stock(s, ids.miner, 'iron_ore') >= stock(beforeMine, ids.miner, 'iron_ore') + 6,
        180000
      );
      await setEnabled(ids.miner, false);
      postMine = await capture('04-c-mined');
      extracted = stock(postMine, ids.miner, 'iron_ore') - stock(beforeMine, ids.miner, 'iron_ore');
      const spentDelta =
        postMine.production.ore.deposits[vein].spent -
        beforeMine.production.ore.deposits[vein].spent;
      assert.equal(spentDelta, extracted);
      assert(
        postMine.production.excavation.removedVolume >
          beforeMine.production.excavation.removedVolume,
        'No actual new excavation volume'
      );
      for (const [id, d] of Object.entries(beforeMine.production.ore.deposits)) {
        assert.equal(postMine.production.ore.deposits[id].capacity, d.capacity);
        if (id !== vein) assert.equal(postMine.production.ore.deposits[id].spent, d.spent);
      }
      check('finite-real-extraction', extracted >= 6, {
        extracted,
        spentDelta,
        cuts: retainCuts(beforeMine, postMine),
      });
    }
    await closeConsole();
    const storageRaw = stock(postMine, ids.storage, 'iron_ore'),
      sourceRaw = stock(postMine, ids.miner, 'iron_ore');
    await route(ids.miner, ids.storage, 'iron_ore');
    await audit(page.getByTestId('production-panel'), 'D C-to-storage route');
    await focusPanel(page.getByTestId('production-panel'));
    await capture('05-d-source-route');
    await setEnabled(ids.rover, true);
    const cargo = await wait('source pickup', (s) => !!s.production.units[ids.rover].cargo, 180000);
    const cargoLock = cargo.production.units[ids.rover].cargo;
    assert(cargoLock.quantity > 0 && cargoLock.itemId === 'iron_ore');
    await setEnabled(ids.rover, false);
    await wait(
      'paused loaded rover',
      (s) => !s.enabled[ids.rover] && /Paused/.test(s.production.units[ids.rover].status),
      15000
    );
    for (const name of ['Pickup buffer', 'Drop-off buffer', 'Cargo resource'])
      assert(
        await page
          .getByTestId('production-panel')
          .getByRole('combobox', { name, exact: true })
          .isDisabled(),
        'Loaded route control unlocked'
      );
    await focusPanel(page.getByTestId('production-panel'));
    await capture('06-d-onboard-ore');
    await setEnabled(ids.rover, true);
    await closeConsole();
    await inspect(ids.rover, { console: false });
    await wait(
      'C to storage delivery',
      (s) =>
        stock(s, ids.miner, 'iron_ore') === 0 &&
        !s.production.units[ids.rover].cargo &&
        stock(s, ids.storage, 'iron_ore') >= storageRaw + sourceRaw,
      480000
    );
    await setEnabled(ids.rover, false);
    await closeConsole();
    await inspect(ids.storage, { console: false });
    const stored = await capture('07-storage-raw');
    assert.equal(
      stored.production.ore.delivered.iron_ore - postMine.production.ore.delivered.iron_ore,
      sourceRaw,
      'Raw unload quest receipt mismatch'
    );
    check(
      'physical-C-D-storage',
      stock(stored, ids.storage, 'iron_ore') === storageRaw + sourceRaw,
      {
        stock: stored.production.units[ids.storage].stock,
        rover: stored.production.units[ids.rover],
        initialCargo: cargoLock,
      }
    );
    await press(world().getByRole('button', { name: 'Move items', exact: true }));
    await pick(world().getByRole('combobox', { name: 'Transfer item', exact: true }), 'iron_ore');
    await press(world().getByRole('button', { name: 'Increase Quantity by 5', exact: true }));
    await audit(page.getByTestId('command-panel'), 'storage raw menu and shortcuts');
    await capture('08-storage-menu');
    assert.equal(
      canonical((await read()).inventory),
      canonical(baseline.inventory),
      'Raw ore moved through pack'
    );
    const beforeFeed = await read(),
      bRaw = stock(beforeFeed, ids.processor, 'iron_ore'),
      feed = stock(beforeFeed, ids.storage, 'iron_ore');
    await route(ids.storage, ids.processor, 'iron_ore');
    await setEnabled(ids.rover, true);
    await closeConsole();
    await inspect(ids.rover, { console: false });
    await wait(
      'storage to B feed',
      (s) =>
        stock(s, ids.storage, 'iron_ore') === 0 &&
        !s.production.units[ids.rover].cargo &&
        stock(s, ids.processor, 'iron_ore') >= bRaw + feed,
      480000
    );
    await setEnabled(ids.rover, false);
    const fed = await capture('09-b-fed');
    check('physical-storage-D-B', stock(fed, ids.processor, 'iron_ore') === bRaw + feed, {
      before: bRaw,
      delivered: feed,
      stock: fed.production.units[ids.processor].stock,
    });
    await closeConsole();
    await inspect(ids.processor);
    const panel = page.getByTestId('production-panel'),
      batches = Math.floor(extracted / 2),
      completedBefore = fed.production.completed.refine_iron_ore || 0,
      ironBefore = stock(fed, ids.processor, 'iron');
    assert(batches >= 3);
    await pick(
      panel.getByRole('combobox', { name: 'Automatic recipe', exact: true }),
      'refine_iron_ore'
    );
    await fill(
      panel.getByRole('spinbutton', { name: 'Batches (0 stops order)', exact: true }),
      batches
    );
    await press(panel.getByRole('button', { name: 'Save batch order', exact: true }));
    await setEnabled(ids.processor, true);
    await audit(panel, 'B recipe and order');
    await closeConsole();
    await inspect(ids.processor, { console: false });
    await wait(
      'B visibly processing',
      (s) =>
        s.production.units[ids.processor].status === 'Processing' &&
        s.production.units[ids.processor].progress > 0 &&
        s.production.units[ids.processor].batches > 0,
      30000
    );
    await focusPanel(page.getByTestId('production-flow'));
    await capture('10-b-running');
    await wait(
      'powered refinement',
      (s) =>
        (s.production.completed.refine_iron_ore || 0) >= completedBefore + batches &&
        s.production.units[ids.processor].batches === 0,
      180000
    );
    const refined = await capture('11-b-output');
    assert.equal(stock(refined, ids.processor, 'iron_ore'), bRaw + feed - batches * 2);
    assert.equal(stock(refined, ids.processor, 'iron'), ironBefore + batches);
    check('real-powered-refining', true, {
      batches,
      inputsPerBatch: 2,
      outputsPerBatch: 1,
      stock: refined.production.units[ids.processor].stock,
      completedDelta: refined.production.completed.refine_iron_ore - completedBefore,
    });
    const beforeReturn = stock(refined, ids.storage, 'iron'),
      metal = stock(refined, ids.processor, 'iron');
    await route(ids.processor, ids.storage, 'iron');
    await setEnabled(ids.rover, true);
    await closeConsole();
    await inspect(ids.rover, { console: false });
    await wait(
      'refined iron to base storage',
      (s) =>
        stock(s, ids.processor, 'iron') === 0 &&
        !s.production.units[ids.rover].cargo &&
        stock(s, ids.storage, 'iron') === beforeReturn + metal,
      480000
    );
    await setEnabled(ids.rover, false);
    await closeConsole();
    await inspect(ids.storage, { console: false });
    await wait(
      '3D storage gauge',
      (s) =>
        s.display?.used ===
        Object.values(s.production.units[ids.storage].stock).reduce((n, q) => n + q, 0),
      15000
    );
    const returned = await warehouseCloseup('12-storage-refined');
    check('refined-storage-and-3D-gauge', true, {
      stock: returned.production.units[ids.storage].stock,
      gauge: returned.display,
    });
    await expand();
    await press(world().getByRole('button', { name: 'Move items', exact: true }));
    await pick(world().getByRole('combobox', { name: 'Transfer item', exact: true }), 'iron');
    await audit(page.getByTestId('command-panel'), 'storage refined menu');
    await capture('13-refined-menu');
    await doneWorld();
  } else {
    if (args['resume-finished-pipeline'] === 'true') {
      assert.equal(previous.completed, false, 'Expected retained incomplete final-navigation run');
      for (const name of [
        'physical-C-D-storage',
        'physical-storage-D-B',
        'real-powered-refining',
        'refined-storage-and-3D-gauge',
      ])
        assert(
          previous.checks.some((c) => c.name === name && c.result === 'pass'),
          'Paid flow was not finished: ' + name
        );
      assert(
        previous.failure.includes("name: 'Done'") && previous.failure.includes('locator.waitFor'),
        'Unexpected unfinished phase'
      );
      assert.deepEqual(previous.errors, [], 'Prior application errors');
      const prior = JSON.parse(
        await fs.readFile(
          path.join(path.dirname(args.report), '13-refined-menu.state-after.json'),
          'utf8'
        )
      );
      assert.equal(
        canonical(baseline.production.ore),
        canonical(prior.production.ore),
        'Finished mining ledger differs'
      );
      assert.equal(
        canonical(baseline.production.excavation),
        canonical(prior.production.excavation),
        'Finished cuts differ'
      );
      for (const id of Object.values(ids))
        for (const key of [
          'stock',
          'batches',
          'progress',
          'recipeId',
          'oreDepositId',
          'oreCursor',
          'oreCursorFrame',
          'oreCursors',
          'sourceId',
          'destinationId',
          'itemId',
          'cargo',
          'produced',
        ])
          assert.equal(
            canonical(baseline.production.units[id][key]),
            canonical(prior.production.units[id][key]),
            'Finished worker state differs ' + id + '/' + key
          );
      for (const key of ['completed', 'hauled'])
        assert.equal(
          canonical(baseline.production[key]),
          canonical(prior.production[key]),
          'Finished counter differs ' + key
        );
      report.retainedPaidFlow = {
        report: args.report,
        checks: previous.checks,
        note: 'All paid material flow already passed; only final public UI/map/reload is resumed.',
      };
    } else {
      assert.equal(previous.completed, true, 'Public replay requires a completed paid run');
    }

    assert.equal(
      previous.deployed.sha,
      deployed.sha,
      'Public artifact differs from the paid artifact'
    );
    assert.equal(
      digest(inputBytes),
      previous.outputSaveSha,
      'Public replay must use exact paid output save'
    );
    for (const [label, id] of [
      ['miner', ids.miner],
      ['rover', ids.rover],
      ['processor', ids.processor],
      ['storage', ids.storage],
    ]) {
      await inspect(id, { console: false });
      await audit(page.getByTestId('station-inspector'), 'public ' + label + ' inspector');
      await capture('public-' + label + '-inspector');
    }
    if (args['storage-closeup'] === 'true') await warehouseCloseup('public-storage-model');
    await expand();
    await press(world().getByRole('button', { name: 'Move items', exact: true }));
    await pick(world().getByRole('combobox', { name: 'Transfer item', exact: true }), 'iron');
    await audit(page.getByTestId('command-panel'), 'public refined storage menu');
    await capture('public-refined-menu');
    check('same-artifact-public-paid-save', true, {
      paidReport: args.report,
      artifactSha: deployed.sha,
      stock: (await read()).production.units[ids.storage].stock,
    });
    await doneWorld();
  }
  const paused = await read(),
    ledger = pausedLedger(paused);
  await press(page.getByRole('button', { name: 'Open orbital atlas', exact: true }));
  await page.locator('.orbital-map').waitFor({ state: 'visible' });
  await capture('14-atlas');
  if (mode === 'touch')
    await press(page.locator('.orbital-map').getByRole('button', { name: /^Return/ }));
  else await page.keyboard.press('Escape');
  await page.locator('.orbital-map').waitFor({ state: 'hidden', timeout: 20000 });
  await page.locator('#canvas').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForFunction(
    () => {
      const d = window.__GAME_DEBUG__?.getState();
      return (
        d?.isPlayerSpawned &&
        !d.isWorldLoading &&
        !window.terrainManager?.isTeleporting &&
        window.scene.isReady()
      );
    },
    null,
    { timeout: 20000 }
  );
  await wait('map return', (s) => !s.busy, 20000);
  assert.equal(
    canonical(pausedLedger(await read())),
    canonical(ledger),
    'Map open/return changed paused ledgers'
  );
  await startGame();
  finalState = await capture('15-reloaded');
  assert.equal(finalState.chart, paused.chart, 'Terrain chart changed during reload');
  assert(
    Math.hypot(finalState.origin.x - paused.origin.x, finalState.origin.z - paused.origin.z) < 1e-5,
    'Saved projected terrain origin changed'
  );
  assert.equal(
    canonical(pausedLedger(finalState)),
    canonical(ledger),
    'Reload changed saved pipeline/terrain ledger'
  );
  const savedMotion = paused.production.units[ids.rover].motion;
  const restoredMotion = finalState.production.units[ids.rover].motion;
  const roverPoseDelta = Math.hypot(
    ...['x', 'y', 'z'].map((key) => restoredMotion.position[key] - savedMotion.position[key])
  );
  assert(roverPoseDelta < 1e-5, 'Rover saved position changed on reload');
  assert(
    Math.abs(restoredMotion.heading - savedMotion.heading) < 1e-6,
    'Rover heading changed on reload'
  );
  assert.equal(restoredMotion.odometer, savedMotion.odometer, 'Rover mileage changed on reload');
  assert(paused.physicalRover && finalState.physicalRover, 'Rendered rover missing');
  const renderedRoverDelta = Math.hypot(
    ...['x', 'y', 'z'].map((key) => finalState.physicalRover[key] - paused.physicalRover[key])
  );
  assert(renderedRoverDelta < 1e-3, 'Rendered rover jumped on reload');
  retainCuts(baseline, finalState);
  assert.equal(canonical(finalState.inventory), canonical(baseline.inventory));
  check('map-and-reload-conservation', true, {
    inventory: finalState.inventory,
    roverPoseDelta,
    renderedRoverDelta,
    spent: finalState.production.ore.deposits[vein].spent,
    oldCuts: retainCuts(baseline, finalState),
    structures: finalState.sites.length,
  });
  assert.deepEqual(report.errors, []);
  report.finalIdentity = await identity();
  report.completed = true;
} catch (error) {
  report.failure = String(error?.stack || error);
  log('failure', { message: String(error) });
  try {
    await capture('failed-checkpoint');
  } catch (e) {
    report.captureFailure = String(e);
  }
} finally {
  report.elapsedSeconds = (Date.now() - start) / 1000;
  try {
    await context.storageState({ path: path.join(out, 'save.json'), indexedDB: true });
    report.outputSaveSha = digest(await fs.readFile(path.join(out, 'save.json')));
  } catch (e) {
    report.saveError = String(e);
    report.completed = false;
  }
  await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  await context.close();
  await browser.close();
}
if (!report.completed) process.exitCode = 1;
