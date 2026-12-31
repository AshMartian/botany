#!/usr/bin/env node
// Explicit, finite prepared endgame tour. Never imports a fixture into an occupied colony.
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { showcaseLayout } from './shared-showcase-layout.mjs';
const options = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const m = /^--([\w-]+)=(.+)$/.exec(arg);
    if (!m) throw Error('Use --url=... --output=... --minutes=120');
    return [m[1], m[2]];
  })
);
const base = new URL(options.url || 'https://ashbox.tailb01c12.ts.net:4175/');
const minutes = Number(options.minutes ?? 120);
if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440)
  throw Error('Minutes must be between 0 and 1440.');
const label = new Date().toISOString().replace(/[:.]/g, '-');
const out = path.resolve(options.output || 'playtest-results/shared-showcase-' + label);
await mkdir(out, { recursive: true });
if ((await readdir(out)).length)
  throw Error('Use a new evidence directory; existing results are retained.');
const fixture = showcaseLayout();
assert.equal(new Set(fixture.rows.map((r) => r.id)).size, fixture.rows.length);
assert.equal(new Set(fixture.lines.map((l) => l.id)).size, fixture.lines.length);
for (const line of fixture.lines) {
  const maximum = line.kind === 'wire' ? 3 : line.kind === 'pipe' ? 4 : 6;
  assert(
    line.from !== line.to && line.sections > 0 && line.sections <= maximum,
    'Invalid prepared connection: ' + line.id
  );
}
const bridge = await build({
  entryPoints: [path.resolve('scripts/qa/shared-showcase-browser.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
});
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=gl-egl',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript({ content: bridge.outputFiles[0].text });
const page = await context.newPage(),
  errors = [];
page.setDefaultTimeout(45000);
page.setDefaultNavigationTimeout(120000);
page.on('pageerror', (e) => errors.push(e.message));
let code, writer;
const ready = async (p = page) => {
  await p.waitForFunction(
    () => {
      const s = window.__GAME_DEBUG__?.getState();
      return s?.isPlayerSpawned && !s.isWorldLoading && s.loadedChunkCount > 0;
    },
    null,
    { timeout: 180000 }
  );
  await p.locator('#loading_overlay').waitFor({ state: 'hidden' });
};
const state = (p = page) =>
  p.evaluate(() => {
    const stores = window.__colonyStores();
    return JSON.parse(
      JSON.stringify({
        sites: stores.get('building').placedBuildings,
        production: stores.get('production').data,
        colony: stores.get('colony').data,
        player: stores.get('inventory').currentPlayerId,
        game: window.__GAME_DEBUG__.getState(),
      })
    );
  });
async function api(action, body, identity = writer) {
  const r = await fetch(new URL('/api/colonies/' + code + '/' + action, base), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(identity
        ? { Authorization: 'Bearer ' + identity.token, 'X-Colony-Connection': identity.connection }
        : {}),
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(action + ': ' + data.error);
  return data;
}
async function checkpoint(name, p = page) {
  await p.evaluate(() => window.game.savePosition());
  await p.screenshot({ path: path.join(out, name + '.png') });
  await writeFile(path.join(out, name + '.json'), JSON.stringify(await state(p), null, 2));
}
async function rendered(p = page) {
  await p.waitForFunction(
    (ids) => {
      const roots = new Set(
        window.scene.transformNodes
          .filter((n) => n.metadata?.buildingId)
          .map((n) => n.metadata.buildingId)
      );
      return ids.every((id) => roots.has(id));
    },
    fixture.rows.map((r) => r.id),
    { timeout: 120000 }
  );
}
async function overview(p = page) {
  await p.locator('#canvas').focus();
  await p.keyboard.press('KeyN');
  const ui = p.getByTestId('world-build-view');
  await ui.waitFor();
  for (let i = 0; i < 8; i++)
    await ui.getByRole('button', { name: 'Zoom out', exact: true }).click();
}
try {
  await page.goto(base.href, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /play with friends/i }).click();
  await page.getByLabel('Your callsign').fill('Showcase guide');
  await page
    .getByRole('button', { name: 'Create colony', exact: true })
    .click({ noWaitAfter: true });
  await page.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
  await ready();
  code = new URL(page.url()).searchParams.get('colony');
  console.log(
    'Preparing shared showcase ' + code + ' with ' + fixture.rows.length + ' declared structures.'
  );
  await page.waitForFunction(
    (rows) => {
      const g = window.__GAME_DEBUG__.getState();
      return rows.every((r) =>
        Number.isFinite(
          window.terrainManager.sampleHeightAtEngine(
            3744 + r.position.x - g.terrainOrigin.x,
            3744 + r.position.z - g.terrainOrigin.z
          )?.y
        )
      );
    },
    fixture.rows,
    { timeout: 90000 }
  );
  const rows = await page.evaluate((rows) => {
    const g = window.__GAME_DEBUG__.getState(),
      player = window.__colonyStores().get('inventory').currentPlayerId;
    return rows.map((r) => {
      const x = 3744 + r.position.x - g.terrainOrigin.x,
        z = 3744 + r.position.z - g.terrainOrigin.z,
        y = window.terrainManager.sampleHeightAtEngine(x, z).y;
      return {
        ...r,
        position: { x, y, z },
        globalPosition: { x: 3744 + r.position.x, y, z: 3744 + r.position.z },
        placedByPlayerId: player,
      };
    });
  }, fixture.rows);
  const unknown = await page.evaluate(
    (rows) =>
      rows
        .filter(
          (r) =>
            !window
              .__colonyStores()
              .get('building')
              .availableBlueprints.some((b) => b.id === r.blueprintId)
        )
        .map((r) => r.blueprintId),
    rows
  );
  assert.deepEqual(unknown, [], 'Every fixture design must exist in the actual game.');
  writer = await api(
    'join',
    { workerSaves: 2, name: 'Declared fixture setup', connection: randomUUID() },
    null
  );
  const lease = await api('begin', { region: 'home', kind: 'action', after: 0, wait: true });
  assert(
    !lease.patches.some((p) => p.db === 'game-buildings' && p.store === 'placed-structures'),
    'Refusing to seed a colony with existing structures.'
  );
  await api('commit', {
    region: 'home',
    fence: lease.fence,
    base: lease.revision,
    requestId: randomUUID(),
    patches: rows.map((r) => ({
      db: 'game-buildings',
      store: 'placed-structures',
      key: r.id,
      value: r,
    })),
  });
  await api('leave', {});
  writer = null;
  console.log('Fixture structures committed.');
  await page.waitForFunction(
    (count) => window.__colonyStores().get('building').placedBuildings.length === count,
    rows.length,
    { timeout: 120000 }
  );
  const setup = await page.evaluate(
    async ({ rows, fixture }) => {
      const stores = window.__colonyStores(),
        p = stores.get('production');
      const prepared = window.__showcasePrepare(
        rows,
        fixture.units,
        fixture.lines,
        fixture.inlets,
        fixture.names
      );
      const nodes = [
        ['south', -22, 65],
        ['middle', -22, 0],
        ['north', -22, -65],
        ['west', -55, -65],
        ['east', 48, -65],
      ].map(([id, x, z]) => ({
        id,
        x: 3744 + x,
        z: 3744 + z,
        y:
          window.terrainManager.sampleHeightAtEngine(
            3744 + x - window.__GAME_DEBUG__.getState().terrainOrigin.x,
            3744 + z - window.__GAME_DEBUG__.getState().terrainOrigin.z
          ).y + 0.04,
      }));
      const edges = [
        ['south', 'middle'],
        ['middle', 'north'],
        ['north', 'west'],
        ['north', 'east'],
      ].map(([from, to], i) => {
        const a = nodes.find((n) => n.id === from),
          b = nodes.find((n) => n.id === to);
        return {
          id: 'tour-road-' + i,
          from,
          to,
          lift: 0,
          piers: [],
          heights: Array.from({ length: 9 }, (_, j) => {
            const x = a.x + ((b.x - a.x) * j) / 8,
              z = a.z + ((b.z - a.z) * j) / 8,
              g = window.__GAME_DEBUG__.getState();
            return (
              window.terrainManager.sampleHeightAtEngine(
                x - g.terrainOrigin.x,
                z - g.terrainOrigin.z
              ).y + 0.04
            );
          }),
        };
      });
      const ok = await p.transact(({ production, colony }) => {
        Object.assign(production, {
          units: prepared.units,
          lines: prepared.lines,
          biology: prepared.biology,
          soy: prepared.soy,
          roads: { nodes, edges },
        });
        const atmosphere = {
          ...colony.data.atmosphere,
          oxygen: 210000,
          co2: 65574,
          imported: 99.35,
          sequestered: 678926,
          solarHeat: 91.5,
          stableSeconds: 120,
          awards: 4,
        };
        colony.stage({
          xp: 10000,
          landed: true,
          green: true,
          clock: 24,
          food: 120,
          settlers: prepared.residents.length,
          nextResident: prepared.residents.length + 1,
          residents: prepared.residents,
          stored: prepared.stored,
          inlets: prepared.inlets,
          names: prepared.names,
          atmosphere,
        });
        return 'Prepared endgame showcase · finite supplies and mature biology';
      });
      if (!ok) throw Error(p.message);
      return {
        residents: prepared.residents.length,
        lines: prepared.lines.length,
        roads: edges.length,
      };
    },
    { rows, fixture }
  );
  console.log('Prepared state validated and saved.');
  await page.evaluate(() => window.game.savePosition());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready();
  await page.waitForFunction(
    (count) => window.__colonyStores().get('building').placedBuildings.length === count,
    rows.length,
    { timeout: 120000 }
  );
  await rendered();
  console.log('All structures rendered after reload.');
  await overview();
  await checkpoint('01-guide-overview');
  await page
    .getByTestId('world-build-view')
    .getByRole('button', { name: 'Done', exact: true })
    .click();
  await page.locator('#canvas').focus();
  await page.keyboard.down('KeyW');
  await new Promise((r) => setTimeout(r, 850));
  await page.keyboard.up('KeyW');
  await checkpoint('02-guide-ground');
  const before = await state();
  await page.waitForFunction(
    () =>
      ['mill', 'press', 'assembler'].some((id) =>
        window
          .__colonyStores()
          .get('production')
          .data.units[id]?.bays?.some((b) => b?.batches < 50)
      ),
    null,
    { timeout: 180000 }
  );
  const after = await state();
  assert(after.colony.clock > before.colony.clock, 'Simulation must actually advance.');
  assert(
    ['mill', 'press', 'assembler'].some(
      (id) =>
        Object.values(after.production.units[id].produced || {}).some((n) => n > 0) ||
        after.production.units[id].bays.some((b) => b?.batches < 50)
    ),
    'At least one prepared factory must process its real queue.'
  );
  console.log('Real factory processing verified. Joining an independent visitor.');
  const visitor = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await visitor.addInitScript({ content: bridge.outputFiles[0].text });
  const guest = await visitor.newPage();
  guest.on('pageerror', (e) => errors.push('visitor: ' + e.message));
  await guest.goto(new URL('/?colony=' + code, base).href, { waitUntil: 'domcontentloaded' });
  await ready(guest);
  await guest.waitForFunction(
    (count) => window.__colonyStores().get('building').placedBuildings.length === count,
    rows.length,
    { timeout: 120000 }
  );
  await rendered(guest);
  const seen = await state(guest);
  assert.deepEqual(seen.sites.map((s) => s.id).sort(), rows.map((s) => s.id).sort());
  assert(seen.colony.settlers > 0);
  assert(Object.values(seen.production.biology.beds).every((b) => b.forest >= 0.9));
  await checkpoint('03-visitor-first-arrival', guest);
  await overview(guest);
  await checkpoint('03-visitor-overview', guest);
  await guest
    .getByTestId('world-build-view')
    .getByRole('button', { name: 'Done', exact: true })
    .click();
  await checkpoint('04-visitor-arrival', guest);
  await guest.evaluate(() => window.game.savePosition());
  await guest.reload({ waitUntil: 'domcontentloaded' });
  await ready(guest);
  assert.equal((await state(guest)).sites.length, rows.length);
  await guest.goto('about:blank');
  await visitor.close();
  const report = {
    mode: 'fixture',
    claim: 'Prepared endgame tour; not earned progression',
    code,
    url: new URL('/?colony=' + code, base).href,
    build: await (await page.request.get(new URL('/build-info.json', base).href)).json(),
    structures: rows.length,
    ...setup,
    clockBefore: before.colony.clock,
    clockAfter: after.colony.clock,
    factories: after.production.units.mill.bays.map((b) => b.batches),
    independentVisitor: true,
    visitorReload: true,
    errors,
    created: new Date().toISOString(),
  };
  assert.deepEqual(errors, []);
  await writeFile(path.join(out, 'session.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  if (minutes > 0) {
    await overview();
    await checkpoint('05-tour-ready');
    await new Promise((resolve) => setTimeout(resolve, minutes * 60000));
  }
} catch (error) {
  await writeFile(
    path.join(out, 'failure.json'),
    JSON.stringify({ code, mode: 'fixture', error: String(error) }, null, 2)
  );
  await page.screenshot({ path: path.join(out, 'failure.png') }).catch(() => undefined);
  throw error;
} finally {
  if (writer) await api('leave', {}).catch(() => undefined);
  await page.goto('about:blank').catch(() => undefined);
  await context.close();
  await browser.close();
}
