import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [bridge, topology] = await Promise.all([
  build({
    entryPoints: [path.join(root, 'scripts/qa/colony-browser.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
  }),
  build({
    entryPoints: [path.join(root, 'src/models/terrain/PlanetTopology.ts')],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
  }),
]);
const module = { exports: {} };
vm.runInNewContext(topology.outputFiles[0].text, { module, exports: module.exports });
const { projectTerrain, PLANET_WIDTH, PLANET_HEIGHT } = module.exports;

function fixture() {
  let state = { terrainChart: 'raster', terrainOrigin: { x: 0, z: 0 } };
  let reads = 0;
  const production = {
    stock: { iron: 7 },
    ore: { deposits: { vein: { capacity: 48, spent: 13 } } },
    excavation: { patches: { cave: { cuts: ['cut-1'] } } },
  };
  const stores = new Map([['production', production]]);
  const pinia = { _s: stores };
  const app = { __vue_app__: { config: { globalProperties: { $pinia: pinia } } } };
  const window = {
    __GAME_DEBUG__: {
      getState: () => {
        reads++;
        return state;
      },
    },
  };
  const selectors = [];
  const document = {
    querySelector: (selector) => {
      selectors.push(selector);
      return selector === '#app' ? app : null;
    },
  };
  vm.runInNewContext(bridge.outputFiles[0].text, { window, document });
  return {
    window,
    stores,
    production,
    pinia,
    selectors,
    setState: (value) => {
      state = value;
    },
    reads: () => reads,
  };
}
function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`);
}
function snapshot(stores) {
  return JSON.stringify([...stores]);
}

test('returns the live Pinia map by identity, including after replacement, without touching authority', () => {
  const f = fixture();
  const before = snapshot(f.stores);
  assert.equal(f.window.__colonyStores(), f.stores);
  assert.equal(f.window.__colonyStores().get('production'), f.production);
  const replacement = new Map([
    ['production', { stock: { water: 3 }, delivered: { iron_ore: 9 } }],
  ]);
  const replacementBefore = snapshot(replacement);
  f.pinia._s = replacement;
  assert.equal(f.window.__colonyStores(), replacement);
  assert.equal(snapshot(f.stores), before);
  assert.equal(snapshot(replacement), replacementBefore);
  assert.deepEqual(f.selectors, ['#app', '#app', '#app']);
  assert.equal(f.reads(), 0);
});

test('normalizes positive and negative raster wrap after adding the current nonzero engine origin', () => {
  const f = fixture();
  const before = snapshot(f.stores);
  for (const sample of [
    {
      origin: { x: PLANET_WIDTH - 20, z: 4000 },
      point: { x: 45, y: -18.75, z: 22 },
      expected: { x: 25, z: 4022 },
    },
    {
      origin: { x: -11, z: 4500 },
      point: { x: -9, y: 113.125, z: 17 },
      expected: { x: PLANET_WIDTH - 20, z: 4517 },
    },
  ]) {
    const state = { terrainChart: 'raster', terrainOrigin: { ...sample.origin, y: 800 } };
    const stateBefore = JSON.stringify(state),
      pointBefore = JSON.stringify(sample.point);
    f.setState(state);
    const result = f.window.__colonyGeographic(sample.point);
    near(result.x, sample.expected.x);
    near(result.z, sample.expected.z);
    assert.equal(result.y, sample.point.y);
    assert.equal(JSON.stringify(state), stateBefore);
    assert.equal(JSON.stringify(sample.point), pointBefore);
    result.x = 999;
    assert.equal(JSON.stringify(sample.point), pointBefore);
  }
  assert.equal(f.reads(), 2);
  assert.equal(snapshot(f.stores), before);
});

for (const [chart, geographic] of [
  ['north', { x: 7150, z: 300 }],
  ['south', { x: 15000, z: PLANET_HEIGHT - 266 }],
])
  test(`maps ${chart} projected coordinates using the actual topology and preserves engine height`, () => {
    const f = fixture();
    const projected = projectTerrain(geographic, chart);
    const point = { x: 23.4, y: -37.5, z: -17.2 };
    const state = {
      terrainChart: chart,
      terrainOrigin: { x: projected.x - point.x, y: 900, z: projected.z - point.z },
    };
    const stateBefore = JSON.stringify(state),
      pointBefore = JSON.stringify(point),
      authority = snapshot(f.stores);
    f.setState(state);
    const result = f.window.__colonyGeographic(point);
    near(result.x, geographic.x);
    near(result.z, geographic.z);
    assert.equal(result.y, point.y);
    assert.equal(JSON.stringify(state), stateBefore);
    assert.equal(JSON.stringify(point), pointBefore);
    assert.equal(snapshot(f.stores), authority);
  });

test('reads chart and origin anew across travel and rebase, including canonical pole longitudes', () => {
  const f = fixture();
  const point = { x: 12, y: 0, z: -8 };
  const authority = snapshot(f.stores);
  const samples = [
    { chart: 'north', origin: { x: -12, z: 8 }, expected: { x: 0, z: 0 } },
    { chart: 'south', origin: { x: -12, z: 8 }, expected: { x: 0, z: PLANET_HEIGHT } },
    { chart: 'raster', origin: { x: 100, z: 4000 }, expected: { x: 112, z: 3992 } },
    { chart: 'raster', origin: { x: 500, z: 5000 }, expected: { x: 512, z: 4992 } },
  ];
  for (const sample of samples) {
    f.setState({ terrainChart: sample.chart, terrainOrigin: sample.origin });
    const result = f.window.__colonyGeographic(point);
    near(result.x, sample.expected.x);
    near(result.z, sample.expected.z);
    assert.equal(result.y, 0);
  }
  assert.equal(f.reads(), samples.length);
  assert.deepEqual(point, { x: 12, y: 0, z: -8 });
  assert.equal(snapshot(f.stores), authority);
});
